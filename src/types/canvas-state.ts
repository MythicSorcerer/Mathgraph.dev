export interface GraphRange {
  min: number;
  max: number;
}

export interface GraphCoordinate {
  x: number;
  y: number;
}

export interface GraphEquation {
  id: string;
  expression: string;
  color?: string;
}

export interface HighlightedCoordinate extends GraphCoordinate {
  animation?: 'pulse' | 'drop' | 'blink';
  label?: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
}

export interface QuizState {
  isActive: boolean;
  title: string;
  // Single-question fields (kept for backward compat with older tool calls)
  question?: string;
  options?: string[];
  correctIndex?: number;
  selectedIndex?: number;
  // Multi-question format (preferred)
  questions: QuizQuestion[];
  // Which question the user is currently viewing
  currentIndex: number;
  // The user's answers: answers[i] = user's selected index for questions[i]
  // undefined means unanswered
  answers: (number | undefined)[];
  // Final score set once all questions are answered
  score: number | null;
}

export interface SimulationParams {
  angle?: number;
  velocity?: number;
  gravity?: number;
  length?: number;
  damping?: number;
}

export type SimulationType = 'projectile' | 'pendulum';

export interface SimulationState {
  type: SimulationType;
  params: SimulationParams;
}

export interface CanvasState {
  equations: GraphEquation[];
  gridCoordinates: GraphCoordinate[];
  xRange: GraphRange;
  yRange: GraphRange;
  highlightedCoordinate?: HighlightedCoordinate;
  quiz: QuizState;
  simulation?: SimulationState;
}
