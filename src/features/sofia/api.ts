export type Session = { authorized: boolean; owner: boolean; device: string }
export type SofiaTurn = {
  id: string
  role: 'user' | 'sofia'
  text: string
  device?: string
  replyTo?: string
  generation?: { model: string; effort: 'medium' | 'ultra' }
}

export async function api<T>(path: string, data?: unknown): Promise<T> {
  const response = await fetch('/api/' + path, data === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'A Sofia não conseguiu concluir a ação.')
  return result as T
}

export const messageOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
