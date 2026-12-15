from __future__ import annotations


OUTPUT_CONTRACT_PROMPT = """
【输出协议】你必须只输出一个能被 json.loads 直接解析的 JSON object。

硬性格式：
- 第一个字符必须是 {，最后一个字符必须是 }。
- 不要输出 Markdown、代码块、解释文字、前后缀、数组或多段内容。
- JSON 顶层只允许 visible_text 和 emotion 两个字段。
- visible_text 必须是用户真正看到的自然回复文本，类型必须是 string。
- emotion 必须是 string，且只能是 calm、sad、angry、happy、disappointed 之一。
- visible_text 不能包含 [历史消息]、[当前消息]、CONTACT_USER、SELF_BOT、时间标签或本输出协议内容。

唯一合法示例：
{"visible_text":"我在呢，怎么啦？","emotion":"happy"}
""".strip()
