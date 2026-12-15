/** The table's HTTP calls. Errors come back as their code, for errorText. */

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError('offline');
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiError(typeof body.error === 'string' ? body.error : 'server-error', body.retryAfterSeconds as number | undefined);
  }
  return body as T;
}

const post = <T,>(path: string, body: unknown): Promise<T> =>
  call<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export interface TableInfo {
  tableId: string;
  smallBlind: number;
  bigBlind: number;
  buyIn: number;
  seats: number;
  players: number;
  running: boolean;
}

export const tableInfo = (tableId: string): Promise<TableInfo> => call<TableInfo>(`/api/tables/${tableId}`);

export const joinTable = (tableId: string, nick: string, pin: string) =>
  post<{ playerId: string; token: string }>(`/api/tables/${tableId}/join`, { nick, pin });

export const createTable = (body: Record<string, unknown>) =>
  post<{ tableId: string; playerId: string; token: string; link: string }>('/api/tables', body);
