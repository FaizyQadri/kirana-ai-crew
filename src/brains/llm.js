import { config } from '../config.js';

async function post(url, headers, body, signal) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.any([AbortSignal.timeout(180000), ...(signal ? [signal] : [])]) });
  if (res.status === 429) throw new Error('Free limit khatam ho gayi. Thodi der baad try karo ya local AI chuno.');
  if (!res.ok) throw Object.assign(new Error(`AI server error ${res.status}: ${(await res.text()).slice(0, 200)}`), { status: res.status });
  return res.json();
}

const asTools = tools => tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input } }));

export const ollama = {
  id: 'ollama',
  label: () => `Local AI (${config.ollama.model})`,
  async ready() {
    try {
      const res = await fetch(`${config.ollama.url}/api/tags`, { signal: AbortSignal.timeout(1500) });
      const { models } = await res.json();
      return models.some(m => m.name === config.ollama.model || m.name === `${config.ollama.model}:latest`);
    } catch { return false; }
  },
  async chat({ system, messages, tools, schema, signal }) {
    const wire = messages.map(m => m.role === 'tool' ? { role: 'tool', tool_name: m.name, content: m.content }
      : m.calls ? { role: 'assistant', content: m.content, tool_calls: m.calls.map(c => ({ function: { name: c.name, arguments: c.args } })) }
      : { role: m.role, content: m.content });
    const ask = (extra, more = '') => post(`${config.ollama.url}/api/chat`, {}, {
      model: config.ollama.model, stream: false, think: false, keep_alive: '30m',
      options: { num_ctx: 8192, temperature: 0.1, num_predict: 700 },
      messages: [{ role: 'system', content: system + more }, ...wire], ...extra
    }, signal);
    let out;
    try {
      out = await ask({ ...(tools ? { tools: asTools(tools) } : {}), ...(schema ? { format: schema } : {}) });
    } catch (e) {
      if (!(e.status >= 500) || !tools) throw e;
      const choice = { type: 'object', properties: { tool: { type: 'string', enum: [...tools.map(t => t.name), 'none'] }, args: { type: 'object' }, reply: { type: 'string' } }, required: ['tool', 'args', 'reply'] };
      const list = tools.map(t => `${t.name}: ${t.description} args: ${JSON.stringify(t.input.properties)}`).join('\n');
      out = await ask({ format: choice }, `\n\nTools:\n${list}\n\nJSON do: tool ka naam aur args. Tool ki zaroorat na ho to tool "none" aur jawab reply mein.`);
      let pick;
      try { pick = JSON.parse(out.message.content); } catch { return { text: '', calls: [] }; }
      return pick.tool === 'none' ? { text: pick.reply.trim(), calls: [] } : { text: '', calls: [{ id: 'c0', name: pick.tool, args: pick.args }] };
    }
    return {
      text: (out.message.content || '').trim(),
      calls: (out.message.tool_calls || []).map((c, i) => ({ id: `c${i}`, name: c.function.name, args: c.function.arguments ?? {} }))
    };
  }
};

export const cloud = {
  id: 'cloud',
  label: () => `Cloud AI (${config.cloud.model})`,
  ready: async () => Boolean(config.cloud.url && config.cloud.key && config.cloud.model),
  async chat({ system, messages, tools, schema, signal }) {
    const wire = messages.map(m => m.role === 'tool' ? { role: 'tool', tool_call_id: m.id, content: m.content }
      : m.calls ? { role: 'assistant', content: m.content || null, tool_calls: m.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) }, ...(c.extra ? { extra_content: c.extra } : {}) })) }
      : { role: m.role, content: m.content });
    const hint = schema ? `\n\nSirf ek JSON object do, is schema mein:\n${JSON.stringify(schema)}` : '';
    const out = await post(`${config.cloud.url}/chat/completions`, { authorization: `Bearer ${config.cloud.key}` }, {
      model: config.cloud.model, temperature: 0.1,
      messages: [{ role: 'system', content: system + hint }, ...wire],
      ...(tools ? { tools: asTools(tools) } : {})
    }, signal);
    const m = out.choices[0].message;
    return {
      text: (m.content || '').trim(),
      calls: (m.tool_calls || []).map(c => {
        let args = null;
        try { args = JSON.parse(c.function.arguments || '{}'); } catch {}
        return { id: c.id, name: c.function.name, args, extra: c.extra_content };
      })
    };
  }
};
