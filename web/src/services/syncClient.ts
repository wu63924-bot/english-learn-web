import { aiBaseUrl } from './aiClient';

export interface CloudSnapshotInfo {
  text: string;
  updatedAt: string;
  bytes: number;
}

export class SyncError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) {
    super(message);
  }
}

async function parseError(response: Response): Promise<SyncError> {
  let code = 'SYNC_FAILED';
  let message = `同步失败（${response.status}）`;
  try {
    const payload = await response.json() as { error?: { code?: string; message?: string } };
    if (payload.error?.code) code = payload.error.code;
    if (payload.error?.message) message = payload.error.message;
  } catch {
    // 保持默认提示
  }
  if (response.status === 401) message = '同步口令不正确，请检查后重试。';
  if (response.status === 404) message = '云端还没有快照。';
  if (response.status === 409) message = '云端快照已被其他设备更新，请先「从云端恢复」再决定是否覆盖。';
  if (response.status === 501) message = '服务端未启用设备同步。';
  return new SyncError(message, code, response.status);
}

export interface UploadOptions {
  /** 上传前读取到的云端版本；带上后服务端会拒绝覆盖比它更新的快照 */
  expectedUpdatedAt?: string | null;
}

/**
 * 上传本机备份文本。
 * 传入 expectedUpdatedAt 时是「乐观并发」：云端在此期间被别的设备改过就会返回 409。
 * 不传则强制覆盖（用于用户确认覆盖的场景）。
 */
export async function uploadSnapshot(
  text: string,
  token: string,
  options: UploadOptions = {}
): Promise<{ updatedAt: string; bytes: number }> {
  const expected = options.expectedUpdatedAt;
  const response = await fetch(`${aiBaseUrl()}/api/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Sync-Token': token,
      ...(expected ? { 'X-Expected-Updated-At': expected } : {})
    },
    body: text
  });
  if (!response.ok) throw await parseError(response);
  const payload = await response.json() as { updatedAt?: string; bytes?: number };
  return { updatedAt: payload.updatedAt ?? new Date().toISOString(), bytes: payload.bytes ?? text.length };
}

/** 读取云端快照；返回原始文本，交由 parseBackup 校验。 */
export async function downloadSnapshot(token: string): Promise<CloudSnapshotInfo> {
  const response = await fetch(`${aiBaseUrl()}/api/sync`, {
    headers: { 'X-Sync-Token': token }
  });
  if (!response.ok) throw await parseError(response);
  const text = await response.text();
  return {
    text,
    updatedAt: response.headers.get('X-Snapshot-Updated-At') ?? new Date().toISOString(),
    bytes: new Blob([text]).size
  };
}
