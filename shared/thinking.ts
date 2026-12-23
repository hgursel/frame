export interface ThinkingLevel {
  label: string;
  value: string;
  enabled: boolean;
  isDefault: boolean;
}

export interface ThinkingSettings {
  enabled: boolean;
  parameter: string;
  levels: ThinkingLevel[];
}

// Saved chats may outlive a connection assignment or a level on that connection.
export function selectedLevel(
  config?: ThinkingSettings,
  choice?: string | null,
  projectDefault?: string | null,
) {
  if (!config?.enabled) return;
  return (
    config.levels.find((l) => l.enabled && l.value === choice) ??
    config.levels.find((l) => l.enabled && l.value === projectDefault) ??
    config.levels.find((l) => l.enabled && l.isDefault)
  );
}
