import { config } from '../config.js';
import { ollama, cloud } from './llm.js';

const LLMS = [ollama, cloud];
const rules = { id: 'rules', label: () => 'Offline rules (AI nahi)', ready: async () => true };
export const BRAINS = [...LLMS, rules];

export async function listBrains() {
  const ready = await Promise.all(BRAINS.map(b => b.ready()));
  const list = BRAINS.map((b, i) => ({ id: b.id, label: b.label(), ready: ready[i], ai: b.id !== 'rules' })).filter(b => b.id !== 'cloud' || b.ready);
  const wanted = list.find(b => b.id === config.brain && b.ready);
  return { list, active: (wanted || list.find(b => b.ready)).id };
}

export const getBrain = id => BRAINS.find(b => b.id === id);
