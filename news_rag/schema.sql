-- ============================================================
-- news_chunk：通用新闻文本切片表（RAG 用）
-- ============================================================
-- 作用：存放从各新闻表（news_hdyw、news_xysx 等）切分出的文本块；
--       etl_chunks 写入，build_faiss 按 chunk_id + chunk_text 生成向量并建 Faiss 索引；
--       检索时用 chunk_id 回表拿到 source_table、news_id、chunk_text，再查新闻表取标题/链接等。
-- 使用前：在 news_db 中执行本文件建表，再运行 python -m news_rag.etl_chunks。
-- ============================================================
CREATE TABLE IF NOT EXISTS `news_chunk` (
  `chunk_id` BIGINT NOT NULL AUTO_INCREMENT COMMENT '切片主键，对应向量索引中的ID',
  `source_table` VARCHAR(64) NOT NULL COMMENT '来源表名，如 news_hdyw、news_xysx',
  `news_id` INT NOT NULL COMMENT '来源新闻表的主键ID',
  `chunk_index` INT NOT NULL COMMENT '同一篇新闻内的切片序号，从0开始',
  `chunk_text` LONGTEXT NOT NULL COMMENT '切片文本内容，通常为 标题+单位+正文片段',
  `start_char` INT NULL DEFAULT NULL COMMENT '在原始 content 文本中的起始字符偏移',
  `end_char` INT NULL DEFAULT NULL COMMENT '在原始 content 文本中的结束字符偏移（开区间）',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '切片生成时间',
  PRIMARY KEY (`chunk_id`),
  KEY `idx_source_table_news` (`source_table`, `news_id`),
  KEY `idx_news_chunk_index` (`news_id`, `chunk_index`),
  KEY `idx_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='新闻文本切片表（RAG 语义检索用）';

