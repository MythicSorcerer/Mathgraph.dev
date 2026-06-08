import type { ChatCompletionTool } from 'openai/resources/chat/completions';

export interface RenderGraphParams {
  /** Multi-line formula strings to render, e.g. ["y = x^2", "y = sin(x)"] */
  formulas: string[];
  /** Optional grid coordinates to display as reference points on the graph. */
  gridCoordinates?: { x: number; y: number }[];
  /** Focused viewport range for the X axis. */
  xRange?: { min: number; max: number };
  /** Focused viewport range for the Y axis. */
  yRange?: { min: number; max: number };
}

export interface ExecutePythonParams {
  /** Python source code containing math logic to execute. */
  code: string;
  /** Optional list of variable bindings to inject into the sandbox. */
  inputs?: Record<string, number>;
}

export interface TriggerCheckpointQuizParams {
  /** Title shown at the top of the quiz card. */
  title: string;
  /** Preferred: an array of questions for a multi-question quiz (aim for 5). */
  questions?: TriggerCheckpointQuizQuestion[];
  /** Fallback: a single question (for backward compat). */
  question?: string;
  /** Multiple-choice options shown for each question. */
  options?: string[];
  /** Index of the correct option in the options array. */
  correctIndex?: number;
}

export interface TriggerCheckpointQuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
}

export interface HighlightGraphCoordinateParams {
  /** X coordinate to highlight on the graph. */
  x: number;
  /** Y coordinate to highlight on the graph. */
  y: number;
  /** Optional animation style for the marker. */
  animation?: 'pulse' | 'drop' | 'blink';
}

export const aiTools: ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'render_graph',
      description:
        'Render or update the graph canvas with one or more math formulas and optional grid points. Use when the response requires plotting equations or adjusting the viewport focus ranges.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          formulas: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of formula strings to plot (one formula per line).',
          },
          gridCoordinates: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                x: { type: 'number' },
                y: { type: 'number' },
              },
              required: ['x', 'y'],
            },
            description: 'Optional reference coordinates to render on the grid.',
          },
          xRange: {
            type: 'object',
            additionalProperties: false,
            properties: {
              min: { type: 'number' },
              max: { type: 'number' },
            },
            required: ['min', 'max'],
            description: 'Viewport bounds for the X axis.',
          },
          yRange: {
            type: 'object',
            additionalProperties: false,
            properties: {
              min: { type: 'number' },
              max: { type: 'number' },
            },
            required: ['min', 'max'],
            description: 'Viewport bounds for the Y axis.',
          },
        },
        required: ['formulas'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_python',
      description:
        'Execute Python math logic in the sandboxed worker and return console output. Use for calculations or symbolic steps that must be computed rather than explained.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          code: {
            type: 'string',
            description: 'Python code to run. Must be deterministic and math-focused.',
          },
          inputs: {
            type: 'object',
            additionalProperties: { type: 'number' },
            description: 'Optional numeric inputs injected as variables.',
          },
        },
        required: ['code'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'trigger_checkpoint_quiz',
      description:
        'Pause chat streaming to show a multiple-choice knowledge check overlay with 5 questions. Use after teaching a concept when you need the learner to confirm understanding.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string', description: 'Headline for the quiz card.' },
          questions: {
            type: 'array',
            description:
              'Array of quiz questions (aim for exactly 5). Each question should test a distinct concept from the lesson.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                question: {
                  type: 'string',
                  description: 'The question text (supports LaTeX/math notation).',
                },
                options: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Answer choices. Include one clearly correct answer and 3 plausible distractors.',
                },
                correctIndex: {
                  type: 'number',
                  description: 'Zero-based index of the correct option in the options array.',
                },
              },
              required: ['question', 'options', 'correctIndex'],
            },
          },
          // Legacy single-question fallback fields (prefer using questions[] above).
          question: {
            type: 'string',
            description: 'Question text (legacy, use questions[] instead).',
          },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Answer choices (legacy, use questions[].options instead).',
          },
          correctIndex: {
            type: 'number',
            description: 'Correct option index (legacy, use questions[].correctIndex instead).',
          },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'highlight_graph_coordinate',
      description:
        'Drop or animate a visual marker at a specific coordinate on the graph. Use to emphasize a solution point or intersection on the canvas.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          x: { type: 'number', description: 'X coordinate to highlight.' },
          y: { type: 'number', description: 'Y coordinate to highlight.' },
          animation: {
            type: 'string',
            enum: ['pulse', 'drop', 'blink'],
            description: 'Optional animation style for the marker.',
          },
        },
        required: ['x', 'y'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_simulation',
      description:
        'Launch an animated real-time physics simulation on the canvas. Use for projectile motion, pendulum swing, or any dynamic physics concept. Prefer this over render_graph for physics topics — the student sees the animation play out live.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          type: {
            type: 'string',
            enum: ['projectile', 'pendulum'],
            description: 'Which simulation to run.',
          },
          params: {
            type: 'object',
            additionalProperties: true,
            description: 'Numeric parameters for the simulation.',
            properties: {
              angle: { type: 'number', description: 'Launch angle in degrees (projectile only).' },
              velocity: { type: 'number', description: 'Initial speed in m/s (projectile only).' },
              gravity: { type: 'number', description: 'Gravitational acceleration m/s² (default 9.8).' },
              length: { type: 'number', description: 'Arm length in meters (pendulum only, default 1.0).' },
              damping: { type: 'number', description: 'Damping coefficient 0–1 (pendulum only, default 0.05).' },
            },
          },
        },
        required: ['type'],
      },
    },
  },
];
