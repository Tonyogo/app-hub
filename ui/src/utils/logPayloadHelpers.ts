export interface PayloadSizeInfo {
  reqBytes: number;
  resBytes: number;
  totalBytes: number;
  formattedReq: string;
  formattedRes: string;
  formattedTotal: string;
}

export function formatBytes(bytes: number): string {
  if (!bytes || isNaN(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function getObjectByteLength(obj: any): number {
  if (!obj) return 0;
  try {
    const jsonStr = typeof obj === 'string' ? obj : JSON.stringify(obj);
    if (!jsonStr) return 0;
    // Use TextEncoder to get accurate UTF-8 byte length
    return new TextEncoder().encode(jsonStr).length;
  } catch {
    return 0;
  }
}

export function calculatePayloadSize(log: any): PayloadSizeInfo {
  if (!log) {
    return {
      reqBytes: 0,
      resBytes: 0,
      totalBytes: 0,
      formattedReq: '0 B',
      formattedRes: '0 B',
      formattedTotal: '0 B',
    };
  }

  const rawReqObj = log.clientRequest ?? log.client_req ?? log.upstreamRequest ?? log.gem_req;
  const rawResObj = log.response ?? log.claude_res ?? log.gem_res;

  let reqBytes = getObjectByteLength(rawReqObj);
  if (reqBytes === 0 && typeof log.reqSize === 'number' && log.reqSize > 0) {
    reqBytes = log.reqSize;
  }

  let resBytes = getObjectByteLength(rawResObj);
  if (resBytes === 0 && typeof log.resSize === 'number' && log.resSize > 0) {
    resBytes = log.resSize;
  }

  const totalBytes = reqBytes + resBytes;

  return {
    reqBytes,
    resBytes,
    totalBytes,
    formattedReq: formatBytes(reqBytes),
    formattedRes: formatBytes(resBytes),
    formattedTotal: formatBytes(totalBytes),
  };
}
