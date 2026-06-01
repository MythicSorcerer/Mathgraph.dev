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

export interface QuizState {
  isActive: boolean;
  title: string;
  question: string;
  options: string[];
  correctIndex: number;
  selectedIndex?: number;
}

export interface CanvasState {
  equations: GraphEquation[];
  gridCoordinates: GraphCoordinate[];
  xRange: GraphRange;
  yRange: GraphRange;
  highlightedCoordinate?: HighlightedCoordinate;
  quiz: QuizState;
}
