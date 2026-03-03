import requests
from bs4 import BeautifulSoup
import time
from urllib.parse import urljoin
from db.database import DatabaseManager


class NewsCrawler:
    def __init__(self, base_url, db_connector):
        self.base_url = base_url  # 栏目根地址：https://news.ncepu.edu.cn/hdyw/
        self.session = requests.Session()
        self.session.headers.update({
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        })
        self.db_connector = db_connector  # 接收数据库连接类实例，复用连接

    def is_url_exist(self, source_url):
        """查询数据库，判断URL是否已存在（使用封装的数据库连接类）"""
        if not source_url or source_url == '无':
            return False

        try:
            # 调用数据库连接类，获取有效连接
            connection = self.db_connector.get_connection()
            with connection.cursor() as cursor:
                # 参数化查询，防止SQL注入，表名改为 news_hdyw
                sql = "SELECT 1 FROM news_hdyw WHERE source_url = %s LIMIT 1"
                cursor.execute(sql, (source_url,))
                return cursor.fetchone() is not None
        except Exception as e:
            print(f"查询URL是否存在失败：{e}")
            return False

    def fetch_list_page(self, list_url):
        """
        获取指定列表页（index.htm、index1.htm...）的内容
        :param list_url: 当前要爬取的列表页URL（如 https://news.ncepu.edu.cn/hdyw/index1.htm）
        """
        try:
            # 访问传入的具体列表页URL（核心修正：不再固定访问 self.base_url）
            response = self.session.get(list_url)
            response.encoding = response.apparent_encoding
            soup = BeautifulSoup(response.text, 'html.parser')

            list_items = []
            for li in soup.select('ul.list10 li'):
                link = li.find('a', href=True)
                if not link:
                    continue

                # 用栏目根地址 self.base_url 拼接详情页URL，保留 hdyw 路径
                detail_url = urljoin(self.base_url, link['href'])

                title_tag = li.select_one('.listTitle')
                title = title_tag.text.strip() if (title_tag and title_tag.text.strip()) else '无'

                author_container = li.select_one('.listAuthor')
                publish_time = '无'
                unit = '无'
                author = '无'

                if author_container:
                    span_tags = author_container.find_all('span')
                    if len(span_tags) >= 1:
                        publish_time = span_tags[0].text.strip() if span_tags[0].text.strip() else '无'
                    if len(span_tags) >= 2:
                        unit = span_tags[1].text.strip() if span_tags[1].text.strip() else '无'
                    if len(span_tags) >= 3:
                        author_raw = span_tags[2].text.strip()
                        author = author_raw.replace('/文', '').replace('/图', '').strip() if author_raw else '无'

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
        """爬取详情页内容（仅提取正文，职责单一）"""
        try:
            if detail_url == '无':
                return ''
            response = self.session.get(detail_url)
            response.encoding = response.apparent_encoding
            soup = BeautifulSoup(response.text, 'html.parser')

            content_div = soup.select_one('.gp-article')
            content = ''
            if content_div:
                for unwanted in content_div.select(
                        '.ad, .recommend, .share-buttons, .gpCmsImg + p[style*="text-align: right"]'):
                    unwanted.decompose()
                paragraphs = content_div.find_all('p')
                valid_paragraphs = [p.text.strip() for p in paragraphs if p.text.strip()]
                content = '\n'.join(valid_paragraphs)

            return content
        except Exception as e:
            print(f"爬取详情页失败 {detail_url}：{e}")
            return ''

    def save_to_database(self, news_data):
        """保存到MySQL数据库（使用封装的数据库连接类）"""
        if not news_data or not news_data.get('content'):
            return

        try:
            # 调用数据库连接类，获取有效连接
            connection = self.db_connector.get_connection()
            with connection.cursor() as cursor:
                sql = """
                INSERT INTO news_hdyw (title, publish_time, author, unit, content, source_url, crawl_time)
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


# ---------------------- 主函数（初始化并运行）----------------------
def main():

    db_connector = DatabaseManager()
    base_url = "https://news.ncepu.edu.cn/hdyw/"
    crawler = NewsCrawler(base_url, db_connector)
    base_list_url = "https://news.ncepu.edu.cn/hdyw/"
    list_urls = []
    list_urls.append(f"{base_list_url}index.htm")
    for page_num in range(40, 60):
        page_url = f"{base_list_url}index{page_num}.htm"
        list_urls.append(page_url)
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

            # 去重验证：判断该详情页是否已爬取过
            if crawler.is_url_exist(detail_url):
                print(f"\n该新闻已存在于数据库，跳过：{item['title']}")
                continue

            print(f"\n正在处理：{item['title']}")
            # 爬取该新闻的详情页正文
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



if __name__ == "__main__":
    main()