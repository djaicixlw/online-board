import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElementLike } from "../src/collab/index.js";
import {
  ALL_LIBRARY_TEMPLATES,
  computePrimitivesBounds,
  exportUserPresetsJson,
  extractSelectedElementsForPreset,
  filterLibraryTemplates,
  getCategoriesForSubject,
  INFORMATICS_TEMPLATES,
  instantiateTemplateToExcalidraw,
  instantiateUserPresetToExcalidraw,
  loadUserPresets,
  MATH_TEMPLATES,
  MAX_USER_LIBRARY_BYTES,
  parseImportedUserPresetsJson,
  PHYSICS_TEMPLATES,
  saveUserPresets,
  USER_LIBRARY_STORAGE_KEY,
  type UserLibraryPreset,
} from "../src/library/index.js";

describe("STEM Library Catalog & Engine", () => {
  it("contains extensive, unique ОГЭ/ЕГЭ templates across Physics, Math, and Informatics", () => {
    expect(PHYSICS_TEMPLATES.length).toBeGreaterThanOrEqual(25);
    expect(MATH_TEMPLATES.length).toBeGreaterThanOrEqual(25);
    expect(INFORMATICS_TEMPLATES.length).toBeGreaterThanOrEqual(20);
    expect(ALL_LIBRARY_TEMPLATES.length).toBeGreaterThanOrEqual(70);

    const seenIds = new Set<string>();
    for (const tpl of ALL_LIBRARY_TEMPLATES) {
      expect(seenIds.has(tpl.id)).toBe(false);
      seenIds.add(tpl.id);
      expect(tpl.title.trim().length).toBeGreaterThan(2);
      expect(tpl.category.trim().length).toBeGreaterThan(2);
      expect(tpl.primitives.length).toBeGreaterThan(0);

      const bounds = computePrimitivesBounds(tpl.primitives);
      expect(Number.isFinite(bounds.width) && bounds.width > 0).toBe(true);
      expect(Number.isFinite(bounds.height) && bounds.height > 0).toBe(true);
    }

    expect(getCategoriesForSubject(ALL_LIBRARY_TEMPLATES, "physics").length).toBeGreaterThanOrEqual(
      3,
    );
    expect(getCategoriesForSubject(ALL_LIBRARY_TEMPLATES, "math").length).toBeGreaterThanOrEqual(3);
    expect(
      getCategoriesForSubject(ALL_LIBRARY_TEMPLATES, "informatics").length,
    ).toBeGreaterThanOrEqual(3);
  });

  it("instantiates every template into valid grouped Excalidraw primitives in both clean and hand styles", () => {
    for (const tpl of ALL_LIBRARY_TEMPLATES) {
      const clean = instantiateTemplateToExcalidraw(tpl, {
        centerX: 250,
        centerY: 180,
        lineStyle: "clean",
      });
      const hand = instantiateTemplateToExcalidraw(tpl, {
        centerX: 0,
        centerY: 0,
        lineStyle: "hand",
      });
      expect(clean.length).toBeGreaterThan(0);
      const groupIds = clean[0]?.groupIds as string[];
      expect(Array.isArray(groupIds) && groupIds.length === 1).toBe(true);
      const sharedGroup = groupIds[0];

      for (const el of clean) {
        expect(el.roughness).toBe(0);
        expect(el.groupIds).toEqual([sharedGroup]);
        expect(el.isDeleted).toBe(false);
        expect(el.version).toBe(1);
        if (el.type === "line" || el.type === "arrow") {
          const pts = el.points as [number, number][];
          expect(pts.length).toBeGreaterThanOrEqual(2);
          expect(pts[0]).toEqual([0, 0]);
        }
      }
      for (const el of hand) {
        expect(el.roughness).toBe(1);
      }
    }
  });

  it("filters by subject/category and searches across all subjects by Russian title/keywords", () => {
    const mechanics = filterLibraryTemplates(ALL_LIBRARY_TEMPLATES, "physics", "Механика", "");
    expect(mechanics.length).toBeGreaterThanOrEqual(6);
    expect(mechanics.every((t) => t.subject === "physics" && t.category === "Механика")).toBe(true);

    const lens = filterLibraryTemplates(ALL_LIBRARY_TEMPLATES, "math", null, "линза");
    expect(lens.some((t) => t.id === "phys-lens-convex")).toBe(true);
    expect(lens.some((t) => t.id === "phys-lens-concave")).toBe(true);

    const cube = filterLibraryTemplates(ALL_LIBRARY_TEMPLATES, "physics", null, "куб");
    expect(cube.some((t) => t.id === "math-cube")).toBe(true);

    const graph = filterLibraryTemplates(ALL_LIBRARY_TEMPLATES, "physics", null, "фано");
    expect(graph.some((t) => t.id === "inf-fano-tree")).toBe(true);
  });

  it("extracts selection (skipping images), normalizes to (0,0), and remaps IDs/bindings on insert", () => {
    const scene: ExcalidrawElementLike[] = [
      {
        id: "r1",
        type: "rectangle",
        x: 100,
        y: 200,
        width: 80,
        height: 40,
        version: 3,
        versionNonce: 101,
        groupIds: ["g-old"],
        boundElements: [
          { id: "t1", type: "text" },
          { id: "outside", type: "arrow" },
        ],
      },
      {
        id: "t1",
        type: "text",
        x: 110,
        y: 210,
        width: 40,
        height: 20,
        text: "R₁",
        version: 2,
        versionNonce: 102,
        groupIds: ["g-old"],
        containerId: "r1",
      },
      {
        id: "img1",
        type: "image",
        x: 150,
        y: 220,
        width: 100,
        height: 100,
        version: 1,
        versionNonce: 103,
      },
    ];

    const extracted = extractSelectedElementsForPreset(scene, { r1: true, t1: true, img1: true });
    expect(extracted.skippedImagesCount).toBe(1);
    expect(extracted.elements).toHaveLength(2);
    expect(extracted.elements[0]?.x).toBe(0);
    expect(extracted.elements[0]?.y).toBe(0);
    expect(extracted.elements[0]?.boundElements).toEqual([{ id: "t1", type: "text" }]);

    const preset: UserLibraryPreset = {
      id: "usr_1",
      title: "Блок",
      createdAt: 1000,
      elements: extracted.elements,
    };
    const inserted = instantiateUserPresetToExcalidraw(preset, { centerX: 500, centerY: 300 });
    expect(inserted).toHaveLength(2);
    expect(inserted[0]?.id).not.toBe("r1");
    expect(inserted[1]?.id).not.toBe("t1");
    expect(inserted[1]?.containerId).toBe(inserted[0]?.id);
    expect(inserted[0]?.boundElements).toEqual([{ id: inserted[1]?.id, type: "text" }]);
    const newGroup = (inserted[0]?.groupIds as string[])[0];
    expect(newGroup).not.toBe("g-old");
    expect(inserted[1]?.groupIds).toContain(newGroup);
  });

  it("persists, exports, imports, and validates user library presets safely", () => {
    const sample: UserLibraryPreset[] = [
      {
        id: "usr_abc",
        title: "Моя схема",
        createdAt: 12345,
        elements: [
          {
            id: "e1",
            type: "rectangle",
            x: 0,
            y: 0,
            width: 50,
            height: 30,
            version: 1,
            versionNonce: 201,
          },
        ],
      },
    ];

    const exported = exportUserPresetsJson(sample);
    const reimported = parseImportedUserPresetsJson(exported);
    expect(reimported.error).toBeUndefined();
    expect(reimported.presets).toHaveLength(1);
    expect(reimported.presets[0]?.title).toBe("Моя схема");

    expect(parseImportedUserPresetsJson("not json").error).toBe("invalid_json");
    expect(parseImportedUserPresetsJson("{}").error).toBe("invalid_format");
    expect(parseImportedUserPresetsJson("x".repeat(MAX_USER_LIBRARY_BYTES + 1)).error).toBe(
      "too_large",
    );

    // Strips image elements on import
    const withImage = JSON.stringify({
      type: "pole-library",
      version: 1,
      presets: [
        {
          id: "usr_mix",
          title: "С картинкой",
          createdAt: 1,
          elements: [
            { id: "ok", type: "ellipse", x: 0, y: 0, width: 10, height: 10, version: 1 },
            { id: "bad", type: "image", x: 0, y: 0, width: 10, height: 10, version: 1 },
          ],
        },
      ],
    });
    const parsedMix = parseImportedUserPresetsJson(withImage);
    expect(parsedMix.presets[0]?.elements).toHaveLength(1);
    expect(parsedMix.presets[0]?.elements[0]?.id).toBe("ok");

    // SSR / throwing localStorage safety
    vi.stubGlobal("window", undefined);
    try {
      expect(loadUserPresets()).toEqual([]);
      expect(saveUserPresets(sample)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }

    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
    });
    try {
      expect(saveUserPresets(sample)).toBe(true);
      expect(store.has(USER_LIBRARY_STORAGE_KEY)).toBe(true);
      expect(loadUserPresets()).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("phys-inclined-plane places the block strictly outside/above the wedge with perpendicular N", () => {
    const tpl = ALL_LIBRARY_TEMPLATES.find((t) => t.id === "phys-inclined-plane");
    expect(tpl).toBeDefined();
    const polys = (tpl?.primitives ?? []).filter((p) => p.kind === "line" && p.closed);
    // First closed polygon is wedge, second is block
    expect(polys.length).toBeGreaterThanOrEqual(2);
    const blockPoly = polys[1];
    expect(blockPoly?.kind).toBe("line");
    const blockPts = blockPoly?.kind === "line" ? blockPoly.points : [];
    expect(blockPts.length).toBeGreaterThanOrEqual(4);

    // Wedge hypotenuse: (30, 195) -> (290, 45)
    for (const [bx, by] of blockPts) {
      const slopeY = 195 - (150 / 260) * (bx - 30);
      expect(by).toBeLessThanOrEqual(slopeY + 1.0);
    }

    // Blue normal force N must be perpendicular to slope (260, -150) and point upward (dy < 0)
    const nArrow = (tpl?.primitives ?? []).find(
      (p) => p.kind === "arrow" && p.stroke === "#2563eb",
    );
    expect(nArrow?.kind).toBe("arrow");
    if (nArrow?.kind === "arrow") {
      const p0 = nArrow.points[0];
      const p1 = nArrow.points[1];
      expect(p0).toBeDefined();
      expect(p1).toBeDefined();
      if (p0 && p1) {
        const dx = p1[0] - p0[0];
        const dy = p1[1] - p0[1];
        const len = Math.hypot(dx, dy);
        const slopeLen = Math.hypot(260, -150);
        const unitDot = (dx * 260 + dy * -150) / (len * slopeLen);
        expect(Math.abs(unitDot)).toBeLessThan(1e-2);
        expect(dy).toBeLessThan(0);
      }
    }
  });

  it("phys-pendulum-math keeps exact string length between equilibrium and displaced bob", () => {
    const tpl = ALL_LIBRARY_TEMPLATES.find((t) => t.id === "phys-pendulum-math");
    expect(tpl).toBeDefined();
    const prims = tpl?.primitives ?? [];
    const pivot = { x: 120, y: 14 };
    const eqBob = prims.find(
      (p) => p.kind === "ellipse" && p.w >= 20 && p.strokeStyle === "dashed",
    );
    const dispBob = prims.find(
      (p) => p.kind === "ellipse" && p.w >= 20 && p.strokeStyle !== "dashed",
    );
    expect(eqBob?.kind).toBe("ellipse");
    expect(dispBob?.kind).toBe("ellipse");
    if (eqBob?.kind === "ellipse" && dispBob?.kind === "ellipse") {
      const eqLen = Math.hypot(eqBob.x + eqBob.w / 2 - pivot.x, eqBob.y + eqBob.h / 2 - pivot.y);
      const dispLen = Math.hypot(
        dispBob.x + dispBob.w / 2 - pivot.x,
        dispBob.y + dispBob.h / 2 - pivot.y,
      );
      expect(Math.abs(eqLen - dispLen)).toBeLessThan(1.0);
    }
  });

  it("phys-lens-convex and phys-lens-concave satisfy exact thin-lens ray intersections", () => {
    // Convex: xL=160, y0=96, F=48, obj A(80,96)->B(80,56) => img A'(280,96)->B'(280,156)
    const convex = ALL_LIBRARY_TEMPLATES.find((t) => t.id === "phys-lens-convex");
    const cPrims = convex?.primitives ?? [];
    const cImg = cPrims.find((p) => p.kind === "arrow" && p.stroke === "#059669");
    const cRay1 = cPrims.find(
      (p) => p.kind === "line" && p.stroke === "#dc2626" && p.points[0]?.[0] === 160,
    );
    const cRay2 = cPrims.find((p) => p.kind === "line" && p.stroke === "#d97706");
    expect(cImg?.kind).toBe("arrow");
    expect(cRay1?.kind).toBe("line");
    expect(cRay2?.kind).toBe("line");
    if (cImg?.kind === "arrow" && cRay1?.kind === "line" && cRay2?.kind === "line") {
      const tip = cImg.points[1];
      const r1End = cRay1.points[1];
      const r2End = cRay2.points[1];
      expect(tip && r1End && r2End).toBeTruthy();
      if (tip && r1End && r2End) {
        // Both rays hit exact image tip B'
        expect(Math.hypot(r1End[0] - tip[0], r1End[1] - tip[1])).toBeLessThan(1.0);
        expect(Math.hypot(r2End[0] - tip[0], r2End[1] - tip[1])).toBeLessThan(1.0);
        // Ray 1 crosses axis at exact right focus F(208, 96)
        const r1Start = cRay1.points[0];
        if (r1Start) {
          const tF = (96 - r1Start[1]) / (r1End[1] - r1Start[1]);
          const xF = r1Start[0] + tF * (r1End[0] - r1Start[0]);
          expect(Math.abs(xF - 208)).toBeLessThan(1.0);
        }
      }
    }

    // Concave: xL=160, y0=104, F=60, obj A(40,104)->B(40,50) => virtual img A'(120,104)->B'(120,86)
    const concave = ALL_LIBRARY_TEMPLATES.find((t) => t.id === "phys-lens-concave");
    const vPrims = concave?.primitives ?? [];
    const vImg = vPrims.find((p) => p.kind === "arrow" && p.stroke === "#059669");
    const vExt = vPrims.find(
      (p) => p.kind === "line" && p.stroke === "#dc2626" && p.strokeStyle === "dashed",
    );
    const vRay2 = vPrims.find((p) => p.kind === "line" && p.stroke === "#d97706");
    expect(vImg?.kind).toBe("arrow");
    expect(vExt?.kind).toBe("line");
    expect(vRay2?.kind).toBe("line");
    if (vImg?.kind === "arrow" && vExt?.kind === "line" && vRay2?.kind === "line") {
      const tip = vImg.points[1];
      const e0 = vExt.points[0];
      const e1 = vExt.points[1];
      const r0 = vRay2.points[0];
      const r1 = vRay2.points[1];
      if (tip && e0 && e1 && r0 && r1) {
        const yExtAtTip = e0[1] + ((tip[0] - e0[0]) / (e1[0] - e0[0])) * (e1[1] - e0[1]);
        const yRay2AtTip = r0[1] + ((tip[0] - r0[0]) / (r1[0] - r0[0])) * (r1[1] - r0[1]);
        expect(Math.abs(yExtAtTip - tip[1])).toBeLessThan(1.0);
        expect(Math.abs(yRay2AtTip - tip[1])).toBeLessThan(1.0);
      }
    }
  });

  it("enforces Russian consistency across all 72 template titles and labels", () => {
    const forbidden = ["Hmax", "XOR", "if / else", "while / for", "LIFO", "FIFO", "T, °C"];
    for (const tpl of ALL_LIBRARY_TEMPLATES) {
      for (const word of forbidden) {
        expect(tpl.title).not.toContain(word);
      }
      for (const p of tpl.primitives) {
        if (p.kind === "text") {
          for (const word of forbidden) {
            expect(p.text).not.toContain(word);
          }
          if (tpl.id === "inf-game-tree") {
            expect(p.text).not.toBe("W");
            expect(p.text).not.toBe("L");
          }
        }
      }
    }
  });
});
