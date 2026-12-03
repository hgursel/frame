export interface UserQuestion {
  id: string;
  header: string;
  question: string;
  multiple?: boolean;
  options: { label: string; description?: string }[];
}
export interface QuestionRequest {
  /** Set by the parent after resolving the registered tool and its privileges. */
  mcpAction?: { server: string; tool: string; arguments: string };
  id: string;
  runId: string;
  questions: UserQuestion[];
}
export interface QuestionAnswer {
  questionId: string;
  selected: string[];
  text: string;
}
