import type { AgentPose } from "./types";

export interface FloorProjectMapping {
  floorIndex: number;
  code: string;
  name: string;
  shortName: string;
  workspacePaths: string[];
  projectId: string;
  keywords: string[];
  defaultRole: string;
}

export interface TowerProjectsConfig {
  version: number;
  machineName: string;
  updatedAt?: string;
  floors: FloorProjectMapping[];
}

export interface BridgeCapabilities {
  hooksListening: boolean;
  hooksInstalled: boolean;
  conversationService: boolean;
  pythonSdk: boolean;
  hookPort: number;
}

export interface ConnectedMachineSummary {
  machineId: string;
  machineName: string;
  lastHeartbeatAt: string | null;
  capabilities: BridgeCapabilities;
}

export interface BridgeConnectionStatus {
  hubConnected: boolean;
  bridgeOnline: boolean;
  machineName: string;
  lastHeartbeatAt: string | null;
  authRequired: boolean;
  capabilities: BridgeCapabilities;
  connectedMachines?: ConnectedMachineSummary[];
}

export interface PathValidationItem {
  path: string;
  exists: boolean;
  isDirectory: boolean;
}

export interface LiveTranscriptEntry {
  id: string;
  role: "user" | "assistant" | "tool" | "thought" | "system";
  text: string;
  time: string;
}

export interface LiveSessionRecord {
  id: string; // conversationId or sdk session id
  floorIndex: number;
  matchedBy: "projectId" | "workspacePath" | "keyword" | "default";
  workspacePath: string;
  title: string;
  name: string;
  role: string;
  pose: AgentPose;
  statusText: string;
  lastTool?: string;
  lastPrompt?: string;
  lastReply?: string;
  streamingReply?: string;
  error?: string;
  source: "hook" | "conversation_service" | "sdk" | "simulated_hook";
  runState: "RUN_STATE_RUNNING" | "RUN_STATE_IDLE" | "RUN_STATE_CANCELLING" | string;
  transcriptPath?: string;
  machineName?: string;
  machineId?: string;
  createdAt: string;
  updatedAt: string;
  recentEvents: LiveTranscriptEntry[];
}

export interface HubActivityEvent {
  id: string;
  time: string;
  floorIndex: number;
  sessionId?: string;
  agentName: string;
  message: string;
  kind: "info" | "tool" | "thought" | "command" | "error" | "system";
}

export interface HubSnapshotPayload {
  type: "snapshot";
  bridge: BridgeConnectionStatus;
  projects: TowerProjectsConfig;
  sessions: LiveSessionRecord[];
  events: HubActivityEvent[];
}

export interface DispatchCommandPayload {
  floorIndex: number;
  prompt: string;
  title?: string;
  sessionId?: string; // If continuing an existing SDK agent session
  machineName?: string; // Optional target station when multiple PCs are connected
  executor?: "auto" | "conversation_service" | "sdk";
}
