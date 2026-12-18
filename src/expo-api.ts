export type ExpoTask = {
  dir: string;
  request: string;
  workflowOnly: boolean;
  workflowFile: string;
  sessions: readonly string[];
};

export type ExpoPick = { agent: string; spec: string; effort: string; interactive: boolean };

export type ExpoContext = {
  taskHome: string;
  fallback: ExpoPick;
  passeCommands: readonly string[];
  doneCardGuide: string;
};

export type ExpoPlan = ExpoPick & {
  folder: string;
  prompt: string;
  commands: readonly string[];
};

export type ExpoPlugin = {
  version: 1;
  id: string;
  plan(task: ExpoTask, passe: ExpoContext): ExpoPlan;
};
