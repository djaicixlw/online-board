import type { ExcalidrawElementLike } from "../collab/index.js";

export type LibrarySubject = "physics" | "math" | "informatics" | "custom";
export type BuiltinLibrarySubject = Exclude<LibrarySubject, "custom">;
export type TemplateStrokeStyle = "solid" | "dashed" | "dotted";
export type TemplateLineStyle = "clean" | "hand";
export type TemplateArrowhead = "arrow" | "bar" | "dot" | "triangle" | null;

export interface RectPrimitive {
  kind: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  stroke?: string;
  bg?: string;
  strokeWidth?: number;
  strokeStyle?: TemplateStrokeStyle;
  round?: boolean;
  opacity?: number;
}

export interface EllipsePrimitive {
  kind: "ellipse";
  x: number;
  y: number;
  w: number;
  h: number;
  stroke?: string;
  bg?: string;
  strokeWidth?: number;
  strokeStyle?: TemplateStrokeStyle;
  opacity?: number;
}

export interface DiamondPrimitive {
  kind: "diamond";
  x: number;
  y: number;
  w: number;
  h: number;
  stroke?: string;
  bg?: string;
  strokeWidth?: number;
  strokeStyle?: TemplateStrokeStyle;
}

export interface LinePrimitive {
  kind: "line";
  points: readonly [number, number][];
  closed?: boolean;
  stroke?: string;
  bg?: string;
  strokeWidth?: number;
  strokeStyle?: TemplateStrokeStyle;
  round?: boolean;
}

export interface ArrowPrimitive {
  kind: "arrow";
  points: readonly [number, number][];
  stroke?: string;
  strokeWidth?: number;
  strokeStyle?: TemplateStrokeStyle;
  startArrowhead?: TemplateArrowhead;
  endArrowhead?: TemplateArrowhead;
  round?: boolean;
}

export interface TextPrimitive {
  kind: "text";
  x: number;
  y: number;
  text: string;
  fontSize?: number;
  color?: string;
  align?: "left" | "center" | "right";
  mono?: boolean;
}

export type LibraryPrimitive =
  | RectPrimitive
  | EllipsePrimitive
  | DiamondPrimitive
  | LinePrimitive
  | ArrowPrimitive
  | TextPrimitive;

export interface LibraryTemplate {
  id: string;
  subject: BuiltinLibrarySubject;
  category: string;
  title: string;
  keywords: readonly string[];
  primitives: readonly LibraryPrimitive[];
}

export interface UserLibraryPreset {
  id: string;
  title: string;
  createdAt: number;
  elements: ExcalidrawElementLike[];
}

export interface LibraryBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}
