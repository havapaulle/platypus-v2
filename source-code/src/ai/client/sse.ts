/**
 * @module ai/client/sse
 * 轻量级、严格遵循 WHATWG EventSource 规范的 SSE（Server-Sent Events）流式解析器。
 * 供 OpenAI 流式清洗使用：支持跨网络分块的 CRLF 拼接、取消时立即释放底层流读取器，
 * 并拒绝把 EOF 当作合法事件结束边界（防止断流截断被误判为完整事件）。
 */
interface ServerSentEvent {
  event: string;
  data: string;
}

/** 按行异步迭代字节流，正确处理 `\n`、`\r` 与跨 chunk 的 `\r\n` 换行边界。 */
async function* readLines(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let ended = false;
  try {
    while (!ended) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      ended = done;
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let start = 0;
      for (let index = 0; index < buffer.length; index++) {
        const character = buffer[index];
        if (character !== '\r' && character !== '\n') continue;
        // CRLF 可以跨网络块, 保留块末尾的 CR, 避免将同一个换行解析成两个事件边界。
        if (character === '\r' && index === buffer.length - 1 && !ended) break;
        yield buffer.slice(start, index);
        if (character === '\r' && buffer[index + 1] === '\n') index++;
        start = index + 1;
      }
      buffer = buffer.slice(start);
    }
    if (buffer) yield buffer;
  } finally {
    // 消费方遇到 [DONE] 或错误时也释放连接, 不等待服务端继续发送或关闭响应。
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** 将 HTTP `Response` 的字节流解析为 `{ event, data }` 异步迭代器，仅在遇到空行边界时产出事件。 */
export async function* readServerSentEvents(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Error('AI 流式响应没有正文');
  let event = '';
  let dataLines: string[] = [];
  for await (const line of readLines(response.body, signal)) {
    if (line === '') {
      if (dataLines.length) yield { event, data: dataLines.join('\n') } satisfies ServerSentEvent;
      event = '';
      dataLines = [];
      continue;
    }
    if (line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }
  // EOF 不能替代 SSE 的空行事件边界, 丢弃未终止事件, 让聚合器发现缺失的结束信息。
}
