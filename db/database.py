"""
数据库连接管理模块

本模块提供统一的数据库连接管理功能，支持：
1. 连接池管理
2. 上下文管理器支持
3. 配置文件读取
4. 异常处理
"""

import pymysql
from pymysql import OperationalError
import os
from dotenv import load_dotenv

# 加载环境变量
load_dotenv()


class DatabaseManager:
    """数据库管理类：提供统一的数据库连接和管理功能"""

    def __init__(self, 
                 host=None, 
                 port=None, 
                 user=None, 
                 password=None, 
                 database=None, 
                 charset='utf8mb4'):
        """
        初始化数据库连接参数
        :param host: 数据库主机
        :param port: 数据库端口
        :param user: 数据库用户名
        :param password: 数据库密码
        :param database: 数据库名
        :param charset: 字符集
        """
        # 优先使用环境变量，其次使用参数，最后使用默认值
        self.host = host or os.getenv('DB_HOST', 'localhost')
        self.port = int(port or os.getenv('DB_PORT', '3306'))
        self.user = user or os.getenv('DB_USER', 'root')
        self.password = password or os.getenv('DB_PASSWORD', '123456')
        self.database = database or os.getenv('DB_NAME', 'news_db')
        self.charset = charset
        self.connection = None  # 存储数据库连接对象

    def get_connection(self):
        """获取数据库连接：不存在则创建，存在则复用（避免频繁创建连接）"""
        try:
            # 1. 如果连接不存在，或已关闭，创建新连接
            if not self.connection or not self.connection.open:
                self.connection = pymysql.connect(
                    host=self.host,
                    port=self.port,
                    user=self.user,
                    password=self.password,
                    database=self.database,
                    charset=self.charset,
                    connect_timeout=30  # 连接超时限制，增强稳定性
                )
            # 2. 返回有效连接
            return self.connection
        except OperationalError as e:
            raise Exception(f"数据库连接失败：{e}（请检查用户名、密码、数据库是否正确）")
        except Exception as e:
            raise Exception(f"获取数据库连接异常：{e}")

    def close_connection(self):
        """关闭数据库连接：避免连接泄露，增强安全性"""
        if self.connection and self.connection.open:
            self.connection.close()
            self.connection = None  # 重置连接对象
            print("数据库连接已关闭")

    def __enter__(self):
        """上下文管理器入口：获取连接"""
        return self.get_connection()

    def __exit__(self, exc_type, exc_val, exc_tb):
        """上下文管理器出口：关闭连接"""
        self.close_connection()

    def __del__(self):
        """析构方法：对象销毁时自动关闭连接，防止遗忘关闭"""
        self.close_connection()


# 创建默认数据库管理器实例
db_manager = DatabaseManager()