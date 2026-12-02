import { run } from './exec';

export interface AudioSource { name: string; label: string }

interface RawSource { name?: string; description?: string; monitor_source?: string }

export function parseMicSources(json: string): AudioSource[] {
  const raw = JSON.parse(json) as RawSource[];
  return raw
    .filter((s) => typeof s.name === 'string' && !s.monitor_source && !s.name.endsWith('.monitor'))
    .map((s) => ({ name: s.name as string, label: s.description || (s.name as string) }));
}

export async function listMics(): Promise<AudioSource[]> {
  return parseMicSources(await run('pactl', ['-f', 'json', 'list', 'sources']));
}

async function trimmed(args: string[]): Promise<string | null> {
  try {
    const out = (await run('pactl', args)).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function defaultMicName(): Promise<string | null> {
  return trimmed(['get-default-source']);
}

export async function systemAudioSource(): Promise<string | null> {
  const sink = await trimmed(['get-default-sink']);
  return sink ? `${sink}.monitor` : null;
}
