"""
新闻表 → news_chunk 切片表 的 ETL 脚本（etl_chunks.py）

【本模块做什么】
- 从 config.NEWS_SOURCES 里配置的每张新闻表（如 news_hdyw、news_xysx）读取 id、title、unit、content；
- 对每条新闻调用 chunker.chunk_news_record 做文本切片；
- 把切出的每一块写入 news_chunk 表（source_table、news_id、chunk_index、chunk_text、start_char、end_char）。

【运行顺序】
- 需要先执行 schema.sql 建好 news_chunk 表；
- 再运行：python -m news_rag.etl_chunks
- 完成后才能运行 build_faiss 生成向量索引。

【依赖】
- MySQL 数据库 news_db 及新闻表已存在；
- 数据库连接使用 news_scrap.conn_db.MySQLConnector（默认 localhost/news_db）。
"""

from typing import Iterable

from db.database import DatabaseManager

from news_rag.config import NEWS_SOURCES
from news_rag.chunker import chunk_news_record


def iter_news_rows(
    connection,
    source_table: str,
    id_column: str,
    title_column: str,
    unit_column: str,
    content_column: str,
    batch_size: int = 500,
) -> Iterable[dict]:
    """
    按页遍历一张新闻表，每次取 batch_size 条，避免一次加载全表。

    参数：
        connection: pymysql 连接对象（由 MySQLConnector.get_connection() 得到）；
        source_table: 表名，如 "news_hdyw"；
        id_column, title_column, unit_column, content_column: 各列列名；
        batch_size: 每批查询条数。

     yields：
        每行一个 dict：{"id", "title", "unit", "content"}，id 为源表主键。
    """
    offset = 0
    while True:
        with connection.cursor() as cursor:
            sql = f"""
            SELECT {id_column} AS id,
                   {title_column} AS title,
                   {unit_column} AS unit,
                   {content_column} AS content
            FROM {source_table}
            ORDER BY {id_column}
            LIMIT %s OFFSET %s
            """
            cursor.execute(sql, (batch_size, offset))
            rows = cursor.fetchall()

        if not rows:
            break

        for row in rows:
            yield {
                "id": row[0],
                "title": row[1],
                "unit": row[2],
                "content": row[3],
            }

        offset += batch_size


def insert_chunks_for_source(connection, source_table: str, news_rows: Iterable[dict]) -> None:
    """
    把「某一来源表」的新闻记录逐条切片，并批量插入 news_chunk 表。

    参数：
        connection: 数据库连接；
        source_table: 当前来源表名（会写入 news_chunk.source_table）；
        news_rows: 该表的行迭代器，每项为 {"id","title","unit","content"}。

    说明：
        - 每条新闻可能产生多行 news_chunk（多块）；
        - 每批插入后执行一次 commit，保证该来源表全部写完即持久化。
    """
    with connection.cursor() as cursor:
        for row in news_rows:
            news_id = row["id"]
            title = row["title"]
            unit = row["unit"]
            content = row["content"]

            _, chunks = chunk_news_record(title=title, unit=unit, content=content)

            if not chunks:
                continue

            values = []
            for ch in chunks:
                values.append((
                    source_table,
                    news_id,
                    ch.chunk_index,
                    ch.chunk_text,
                    ch.start_char,
                    ch.end_char,
                ))

            sql = """
            INSERT IGNORE INTO news_chunk (source_table, news_id, chunk_index, chunk_text, start_char, end_char)
            VALUES (%s, %s, %s, %s, %s, %s)
            """
            cursor.executemany(sql, values)

        connection.commit()


def main() -> None:
    """
    主入口：按 config.NEWS_SOURCES 顺序处理每一张新闻表。

    流程：对每张表调用 iter_news_rows 取数据 → insert_chunks_for_source 切片并写入 news_chunk。
    执行前请确保 news_chunk 表已创建（运行 schema.sql）。
    """
    db = DatabaseManager()
    connection = db.get_connection()

    try:
        for src in NEWS_SOURCES:
            print(f"\n====== 开始处理来源表：{src.source_table} ======")
            rows_iter = iter_news_rows(
                connection=connection,
                source_table=src.source_table,
                id_column=src.id_column,
                title_column=src.title_column,
                unit_column=src.unit_column,
                content_column=src.content_column,
            )
            insert_chunks_for_source(connection, src.source_table, rows_iter)
            print(f"完成来源表 {src.source_table} 的切片写入。")
    finally:
        db.close_connection()


if __name__ == "__main__":
    main()

