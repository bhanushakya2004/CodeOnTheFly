export interface RuntimeConfigInfo {
  modelProvider: string;
  modelId: string;
  awsRegion: string;
  defaultVariant: string;
  codemodeWorkerUrl: string;
  availableModels?: string[];
}

export interface ConversationItem {
  id: string;
  title: string;
  status: string;
  updatedAt: string;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant" | "system_note";
  content: string;
  createdAt: string;
}

export interface CodeArtifactView {
  id: string;
  sha256: string;
  code: string;
  sizeBytes: number;
  validationStatus: "pending" | "passed" | "rejected";
  validationFindings: Array<{ ruleId: string; severity: string; message: string }>;
}

export interface ExecutionView {
  id: string;
  artifactId: string;
  status: string;
  durationMs: number;
  resultBytes: number;
  resultTruncated: boolean;
  resultPreview: string | null;
  subcalls: number;
  errorMessage: string | null;
  logs?: string;
}

export interface ModelTurnView {
  turn: number;
  modelId: string;
  awsRegion: string;
  status: "calling" | "done" | "error";
  thinkingText?: string;
  assistantText?: string;
  toolCalls?: string[];
  usage?: TokenUsageView;
}

export interface NodeStepState {
  node: string;
  step: number;
  status: "running" | "done";
  durationMs?: number;
}

export interface TokenUsageView {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
}
