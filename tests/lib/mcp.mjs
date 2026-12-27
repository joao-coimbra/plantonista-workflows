import { readEnv } from '../../scripts/setup.mjs';

const URL = 'http://localhost:5678/mcp/oncall-ops';

/** A resposta pode vir em JSON ou em um evento SSE. */
const parse = (text) => JSON.parse(text.startsWith('{') ? text : text.split('\n').find((line) => line.startsWith('data:')).slice(5));

export function post(body, headers = {}) {
  return fetch(URL, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  });
}

const HELLO = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };

/** Cliente MCP mínimo: abre a sessão e devolve `request` e `callTool`. */
export async function connect() {
  const headers = { authorization: `Bearer ${readEnv().MCP_OPS_TOKEN}` };
  const response = await post(HELLO, headers);
  if (!response.ok) throw new Error(`initialize: HTTP ${response.status}`);
  const session = response.headers.get('mcp-session-id');
  if (session) headers['mcp-session-id'] = session;
  await response.text();
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, headers);
  let id = 1;
  const request = async (method, params = {}) => {
    const reply = await post({ jsonrpc: '2.0', id: ++id, method, params }, headers);
    const { result, error } = parse(await reply.text());
    if (error) throw new Error(`${method}: ${error.message}`);
    return result;
  };
  const callTool = async (name, args) => {
    const result = await request('tools/call', { name, arguments: args });
    const text = result.content.map((part) => part.text).join('');
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };
  return { request, callTool };
}
