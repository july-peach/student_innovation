"""
filename:xysx_scrapy

datetime:Created on 2026/1/30 18:25
@author:cjw20
software:PyCharm
"""
"""
this is a function description
"""
import requests
from bs4 import BeautifulSoup
import time
from urllib.parse import urljoin
from db.database import DatabaseManager


class NewsCrawler:
    def __init__(self, base_url, db_connector):
        self.base_url = base_url  # 新栏目根地址（比如校园时讯的根地址）
        self.session = requests.Session()
        self.session.headers.update({
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        })
        self.db_connector = db_connector

    def is_url_exist(self, source_url):
        """查询数据库去重（注意表名需对应新栏目）"""
        if not source_url or source_url == '无':
            return False

        try:
            connection = self.db_connector.get_connection()
            with connection.cursor() as cursor:
                # 若新栏目用新表，需修改表名（比如news_campus）
                sql = "SELECT 1 FROM news_xysx WHERE source_url = %s LIMIT 1"
                cursor.execute(sql, (source_url,))
                return cursor.fetchone() is not None
        except Exception as e:
            print(f"查询URL是否存在失败：{e}")
            return False

    def fetch_list_page(self, list_url):
        """适配新列表页结构：ul.list8 + 新的信息提取规则"""
        try:
            response = self.session.get(list_url)
            response.encoding = response.apparent_encoding
            soup = BeautifulSoup(response.text, 'html.parser')

            list_items = []
            # 核心修改1：列表容器从ul.list10改为ul.list8
            for li in soup.select('ul.list8 li'):
                link = li.find('a', href=True)
                if not link:
                    continue

                # 拼接详情页URL（保持用base_url）
                detail_url = urljoin(self.base_url, link['href'])

                # 核心修改2：标题提取（新结构中title在.listTitle标签）
                title_tag = li.select_one('.listTitle')
                title = title_tag.text.strip() if (title_tag and title_tag.text.strip()) else '无'

                # 核心修改3：时间、单位、作者提取（新结构的层级）
                publish_time = '无'
                unit = '无'
                author = '无'

                # 提取发布时间（新结构中.time标签）
                time_tag = li.select_one('.year')
                if time_tag:
                    publish_time = time_tag.text.strip()

                # 提取单位和作者（新结构中.listAuthor下的span）
                author_container = li.select_one('.listAuthor')
                if author_container:
                    # 新结构中：单位和作者在同一容器的不同span
                    span_tags = author_container.find_all('span')
                    if len(span_tags) >= 2:
                        unit = span_tags[1].text.strip() if span_tags[1].text.strip() else '无'
                    if len(span_tags) >= 3:
                        author = span_tags[2].text.strip() if span_tags[2].text.strip() else '无'

                list_items.append({
                    'detail_url': detail_url,
                    'title': title,
                    'publish_time': publish_time,
                    'author': author,
                    'unit': unit
                })

            return list_items
        except Exception as e:
            print(f"获取列表页失败：{e}")
            return []

    def fetch_detail_page(self, detail_url):
        """适配新详情页结构：正文定位+过滤规则调整"""
        try:
            if detail_url == '无':
                return ''
            response = self.session.get(detail_url)
            response.encoding = response.apparent_encoding
            soup = BeautifulSoup(response.text, 'html.parser')

            # 核心修改4：详情页正文容器仍为.gp-article，但过滤规则调整
            content_div = soup.select_one('.gp-article')
            content = ''
            if content_div:
                # 过滤页脚的"初审/复审/责任编辑"等无关内容
                for unwanted in content_div.select(
                        'p[style*="text-align: right"], .ad, .recommend, .share-buttons'):
                    unwanted.decompose()
                # 提取所有有效段落
                paragraphs = content_div.find_all('p')
                valid_paragraphs = [p.text.strip() for p in paragraphs if p.text.strip()]
                content = '\n'.join(valid_paragraphs)

            return content
        except Exception as e:
            print(f"爬取详情页失败 {detail_url}：{e}")
            return ''

    def save_to_database(self, news_data):
        """保存数据（若新栏目用新表，需修改SQL中的表名）"""
        if not news_data or not news_data.get('content'):
            return

        try:
            connection = self.db_connector.get_connection()
            with connection.cursor() as cursor:
                # 若新栏目用新表，需修改表名为对应表（比如news_campus）
                sql = """
                INSERT INTO news_xysx (title, publish_time, author, unit, content, source_url, crawl_time)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """
                params = (
                    news_data['title'],
                    news_data['publish_time'],
                    news_data['author'],
                    news_data['unit'],
                    news_data['content'],
                    news_data['source_url'],
                    news_data['crawl_time']
                )
                cursor.execute(sql, params)

            connection.commit()
            print(f"保存成功：{news_data['title']}")
        except Exception as e:
            try:
                connection = self.db_connector.get_connection()
                if connection and connection.open:
                    connection.rollback()
            except:
                pass
            print(f"保存数据库失败：{e}")


def main():
    # 注意：需替换为新栏目的根地址（比如校园时讯的base_url）
    new_base_url = "https://news.ncepu.edu.cn/xysx/"  # 替换为实际新栏目根地址
    db_connector = DatabaseManager()
    crawler = NewsCrawler(new_base_url, db_connector)

    # 构造新栏目的列表页URL（根据实际分页规则调整）
    base_list_url = new_base_url
    list_urls = []
    list_urls.append(f"{base_list_url}index.htm")  # 第一页
    # 构造后续分页（根据新栏目的分页命名规则调整，比如index1.htm、index2.htm）
    for page_num in range(1, 10):
        page_url = f"{base_list_url}index{page_num}.htm"
        list_urls.append(page_url)

    # 执行爬取
    for list_url in list_urls:
        print(f"\n=====================================")
        print(f"开始爬取列表页：{list_url}")
        print(f"=====================================")
        list_items = crawler.fetch_list_page(list_url)

        if not list_items:
            print("该列表页无有效数据或无法访问，跳过")
            continue

        for item in list_items:
            detail_url = item['detail_url']
            if detail_url == '无':
                continue

            if crawler.is_url_exist(detail_url):
                print(f"\n该新闻已存在于数据库，跳过：{item['title']}")
                continue

            print(f"\n正在处理：{item['title']}")
            content = crawler.fetch_detail_page(detail_url)

            if content:
                news_data = {
                    'title': item['title'],
                    'publish_time': item['publish_time'],
                    'author': item['author'],
                    'unit': item['unit'],
                    'content': content,
                    'source_url': detail_url,
                    'crawl_time': time.strftime('%Y-%m-%d %H:%M:%S')
                }
                crawler.save_to_database(news_data)
            else:
                print("正文为空，不保存")

            time.sleep(1)


if __name__ == "__main__":
    main()