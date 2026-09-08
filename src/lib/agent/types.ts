export type Kpi = {
  label: string;
  value: string;
  delta?: { value: string; direction: "up" | "down" | "flat" };
};

export type ChartView = {
  type: "line" | "bar";
  title: string;
  valuePrefix?: string;
  data: { label: string; value: number }[];
};

export type TableView = {
  title: string;
  columns: string[];
  rows: string[][];
};

/**
 * The visual half of an answer. Voice reads `answer`, the screen renders this —
 * both come from the same tool result, so they can never disagree.
 */
export type AnswerView = {
  kpis: Kpi[];
  chart?: ChartView;
  table?: TableView;
  drafts?: { to: string; channel: string; body: string }[];
};

export type SuggestedAction = { label: string; prompt: string };

export type RessaAnswer = {
  answer: string;
  view: AnswerView;
  suggestedActions: SuggestedAction[];
  toolsUsed: string[];
  grounded: boolean;
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};
