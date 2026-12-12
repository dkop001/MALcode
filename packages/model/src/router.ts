import type { LocalModelInfo } from '@copilot/shared';
import { CLOUD_PROVIDERS } from './cloud';

export type ModelKind = 'cloud' | 'local';

export interface RoutingPolicy {
  role: string;
  prefer: ModelKind;
  fallback?: ModelKind;
  model?: string;
  providerId?: string;
}

export interface RoleModelRoute {
  role: string;
  providerId: string;
  modelId: string;
  kind: ModelKind;
  reason: string;
}

export interface ModelRouterOptions {
  policies: RoutingPolicy[];
  localModels: LocalModelInfo[];
  privacyMode: boolean;
  cloudModelOverrides?: Record<string, string>; // role -> "providerId:modelId"
}

export interface CloudKeyStatus {
  provider: string;
  configured: boolean;
}

export class ModelRouter {
  private policies: Map<string, RoutingPolicy> = new Map();
  private localModels: LocalModelInfo[] = [];
  private privacyMode: boolean;
  private cloudModelOverrides: Map<string, string> = new Map();

  constructor(opts: ModelRouterOptions) {
    this.setPolicies(opts.policies);
    this.localModels = opts.localModels;
    this.privacyMode = opts.privacyMode;
    if (opts.cloudModelOverrides) {
      this.cloudModelOverrides = new Map(Object.entries(opts.cloudModelOverrides));
    }
  }

  setPolicies(policies: RoutingPolicy[]) {
    this.policies = new Map(policies.map((p) => [p.role, p]));
  }

  setCloudModelOverrides(overrides: Record<string, string>) {
    this.cloudModelOverrides = new Map(Object.entries(overrides));
  }

  setPrivacyMode(enabled: boolean) {
    this.privacyMode = enabled;
  }

  route(role: string): RoleModelRoute | null {
    const policy = this.policies.get(role);
    if (!policy) return null;

    // Per-role override wins over everything
    const override = this.cloudModelOverrides.get(role);
    if (override) {
      const [providerId, modelId] = override.split(':');
      if (providerId && modelId) {
        return { role, providerId, modelId, kind: 'cloud', reason: 'per-role override' };
      }
    }

    const prefer = this.privacyMode ? 'local' : policy.prefer;

    if (prefer === 'local') {
      const local = this.localModels.find((m) => {
        if (role === 'screen' || role === 'vision') return m.hasVision;
        return true;
      });
      if (local) {
        return { role, providerId: 'local', modelId: local.path, kind: 'local', reason: 'local model available' };
      }
    }

    // Cloud fallback
    return {
      role,
      providerId: policy.providerId ?? 'openrouter',
      modelId: policy.model ?? 'openrouter/auto',
      kind: 'cloud',
      reason: prefer === 'local' ? 'no local model available' : 'cloud preference',
    };
  }

  listLocal(): LocalModelInfo[] {
    return this.localModels;
  }

  status(): Array<CloudKeyStatus> {
    // router doesn't know key state; provider-side fills this in
    return CLOUD_PROVIDERS.map((p) => ({ provider: p.id, configured: false }));
  }
}
