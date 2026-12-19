export interface CodemodeWorkerdOptions {
  host?: string;
  port?: number;
  environment?: string;
  gatewayUrl?: string;
  gatewayToolsUrl?: string;
  gatewayWorkerToken?: string;
  codemodeWorkerToken?: string;
}

export interface CodemodeWorkerdHandle {
  url: string;
  healthUrl: string;
  port: number;
  close(): Promise<void>;
}

export function startCodemodeWorkerd(
  options?: CodemodeWorkerdOptions,
): Promise<CodemodeWorkerdHandle>;
