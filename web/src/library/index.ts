import { INFORMATICS_TEMPLATES } from "./templates/informatics.js";
import { MATH_TEMPLATES } from "./templates/math.js";
import { PHYSICS_TEMPLATES } from "./templates/physics.js";
import type { BuiltinLibrarySubject, LibraryTemplate } from "./types.js";

export { PHYSICS_TEMPLATES, MATH_TEMPLATES, INFORMATICS_TEMPLATES };

export const ALL_LIBRARY_TEMPLATES: readonly LibraryTemplate[] = [
  ...PHYSICS_TEMPLATES,
  ...MATH_TEMPLATES,
  ...INFORMATICS_TEMPLATES,
];

export function getCategoriesForSubject(
  templates: readonly LibraryTemplate[],
  subject: BuiltinLibrarySubject,
): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const tpl of templates) {
    if (tpl.subject === subject && !seen.has(tpl.category)) {
      seen.add(tpl.category);
      categories.push(tpl.category);
    }
  }
  return categories;
}

/**
 * Filters templates by subject & category, or searches across ALL subjects
 * when a non-empty search query is provided.
 */
export function filterLibraryTemplates(
  templates: readonly LibraryTemplate[],
  subject: BuiltinLibrarySubject,
  category: string | null,
  query: string,
): LibraryTemplate[] {
  const q = query.trim().toLowerCase();
  if (q) {
    return templates.filter(
      (tpl) =>
        tpl.title.toLowerCase().includes(q) ||
        tpl.category.toLowerCase().includes(q) ||
        tpl.keywords.some((kw) => kw.toLowerCase().includes(q)),
    );
  }
  return templates.filter(
    (tpl) => tpl.subject === subject && (!category || tpl.category === category),
  );
}

export * from "./types.js";
export * from "./builders.js";
export * from "./user-library.js";
