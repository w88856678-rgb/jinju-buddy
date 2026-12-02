import { setTimeout as sleep } from 'node:timers/promises';
import { lunaEndpoint, modelEndpoint, quoteModel, quoteModelLabel } from './config.js';

// These are two distinct credential domains. Never forward an API key on redirects.
let retryBusy = false;
let retryAfter = 0;

async function attempt(token, messages, limit, timeout, charge, model = quoteModel, signal) {
  signal?.throwIfAborted();
  charge?.();
  const luna = model === 'gpt-6-luna';
  const label = luna ? 'GPT-6 Luna' : quoteModelLabel;
  const options = luna
    ? { reasoning_effort: 'none', max_completion_tokens: limit, response_format: { type: 'json_object' }, store: false }
    : { reasoning_effort: 'no_think', max_tokens: limit, temperature: 0 };
  let response, data;
  try {
    const timer = AbortSignal.timeout(timeout);
    response = await fetch(luna ? lunaEndpoint : modelEndpoint, {
      method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([timer,signal]) : timer,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: false, ...options, messages }),
    });
    if (response.ok) data = await response.text();
  } catch {
    signal?.throwIfAborted();
    throw Object.assign(new Error(label + ' 网关连接失败或超时'), { transient: true });
  }
  if (!response.ok) {
    const wait = response.headers.get('retry-after');
    const delay = wait == null ? 0 : /^\d+$/u.test(wait) ? Number(wait) * 1000 : Math.max(0, Date.parse(wait) - Date.now()) || 0;
    const requestId = response.headers.get('x-request-id') || response.headers.get('x-tc-requestid') || '';
    const reference = /^[\w.-]{1,96}$/u.test(requestId) ? ' · 请求 ' + requestId : '';
    await response.body?.cancel().catch(() => {});
    throw Object.assign(new Error(label + ' 请求失败（HTTP ' + response.status + '）' + reference), {
      transient: [408, 500, 502, 503, 504].includes(response.status), retryDelay: delay,
    });
  }
  try {
    const { choices } = JSON.parse(data);
    if (choices?.[0]?.finish_reason === 'length') throw new Error();
    const content = choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
    return JSON.parse(content);
  } catch {
    throw new Error(label + ' 返回格式不完整');
  }
}

export function requestManualDraft(token, messages, charge, signal) {
  if (!token) throw new Error('尚未配置 GPT-6 Luna 密钥');
  return attempt(token, messages, 170, 4500, charge, 'gpt-6-luna', signal);
}

export async function requestEditorial(token, messages, limit, charge, deadline) {
  if (!token) throw new Error('尚未配置 ' + quoteModelLabel + ' 密钥');
  try {
    return { data: await attempt(token, messages, limit, 12000, charge) };
  } catch (error) {
    const delay = Math.max(160, error.retryDelay || 0);
    if (!error.transient || retryBusy || Date.now() < retryAfter || deadline - Date.now() - delay < 1200) throw error;
    retryBusy = true;
    try {
      await sleep(delay);
      const remaining = deadline - Date.now();
      if (remaining < 1000) throw error;
      const data = await attempt(token, messages, limit, remaining, charge);
      return { data, notice: error.message + '，补试成功' };
    } catch (second) {
      retryAfter = Date.now() + 15000;
      if (second === error || second.status === 429) throw second;
      throw new Error(error.message + '，补试未恢复：' + second.message);
    } finally {
      retryBusy = false;
    }
  }
}
