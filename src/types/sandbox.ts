export type SandboxCategory =
  | 'space'
  | 'physics'
  | 'mechanics'
  | 'city'
  | 'lab'
  | 'nature'
  | 'custom';

export type SandboxEngine = 'threejs' | 'canvas2d';

export interface SandboxParamOption {
  value: string;
  label: string;
}

export interface SandboxParam {
  id: string;
  label: string;
  type: 'range' | 'boolean' | 'select';
  min?: number;
  max?: number;
  step?: number;
  value: number | boolean | string;
  unit?: string;
  options?: SandboxParamOption[];
}

export interface SandboxSimulation {
  id: string;
  title: string;
  description: string;
  category: SandboxCategory;
  engine: SandboxEngine;
  code: string;
  params: SandboxParam[];
  actionLabel?: string;
  tips: string[];
  version: number;
  isPreset?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SandboxSelectedObject {
  name: string;
  details?: string;
  metrics?: Record<string, string | number>;
}

export interface SandboxTelemetry {
  fps?: number;
  simTime?: number;
  metrics?: Record<string, string | number>;
  selectedObject?: SandboxSelectedObject | null;
}

export interface SandboxAssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  mode: 'ask' | 'edit' | 'create' | 'repair';
  content: string;
  createdAt: number;
  error?: boolean;
}
