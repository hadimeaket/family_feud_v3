import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type QuestionCategory = string;

export type CatalogAnswer = {
  text: string;
  points: number;
};

export type CatalogQuestion = {
  id: string;
  category: QuestionCategory;
  text: string;
  answers: CatalogAnswer[];
};

export type QuestionsCatalog = {
  categories: QuestionCategory[];
  questions: CatalogQuestion[];
};

export type QuestionsApi = {
  getAllQuestions: () => CatalogQuestion[];
  getQuestionById: (id: string) => CatalogQuestion | undefined;
  getCategories: () => QuestionCategory[];
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function asInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (!Number.isInteger(value)) return undefined;
  return value;
}

function validateCatalog(raw: unknown): QuestionsCatalog {
  if (!raw || typeof raw !== "object") {
    throw new Error("questions.json: root must be an object");
  }

  const obj = raw as Record<string, unknown>;
  const categoriesRaw = obj.categories;
  const questionsRaw = obj.questions;

  if (!Array.isArray(categoriesRaw) || categoriesRaw.length === 0) {
    throw new Error("questions.json: categories must be a non-empty array");
  }

  const categories = categoriesRaw.map((c) => {
    if (!isNonEmptyString(c))
      throw new Error("questions.json: category must be a non-empty string");
    return c.trim();
  });

  const uniqueCategories = new Set(categories);
  if (uniqueCategories.size !== categories.length) {
    throw new Error("questions.json: categories must be unique");
  }

  if (!Array.isArray(questionsRaw) || questionsRaw.length === 0) {
    throw new Error("questions.json: questions must be a non-empty array");
  }

  const seenIds = new Set<string>();
  const questions: CatalogQuestion[] = questionsRaw.map((q, i) => {
    if (!q || typeof q !== "object") {
      throw new Error(`questions.json: questions[${i}] must be an object`);
    }

    const qObj = q as Record<string, unknown>;

    const id = qObj.id;
    const category = qObj.category;
    const text = qObj.text;
    const answersRaw = qObj.answers;

    if (!isNonEmptyString(id))
      throw new Error(`questions.json: questions[${i}].id must be a string`);
    if (seenIds.has(id))
      throw new Error(`questions.json: duplicate question id '${id}'`);
    seenIds.add(id);

    if (!isNonEmptyString(category)) {
      throw new Error(
        `questions.json: questions[${i}].category must be a string`
      );
    }
    if (!uniqueCategories.has(category)) {
      throw new Error(
        `questions.json: questions[${i}].category '${category}' not in categories`
      );
    }

    if (!isNonEmptyString(text)) {
      throw new Error(`questions.json: questions[${i}].text must be a string`);
    }

    if (!Array.isArray(answersRaw)) {
      throw new Error(
        `questions.json: questions[${i}].answers must be an array`
      );
    }
    if (answersRaw.length < 5 || answersRaw.length > 8) {
      throw new Error(
        `questions.json: questions[${i}].answers must have 5-8 items`
      );
    }

    const answers: CatalogAnswer[] = answersRaw.map((a, j) => {
      if (!a || typeof a !== "object") {
        throw new Error(
          `questions.json: questions[${i}].answers[${j}] must be an object`
        );
      }
      const aObj = a as Record<string, unknown>;
      const aText = aObj.text;
      const points = aObj.points;

      if (!isNonEmptyString(aText)) {
        throw new Error(
          `questions.json: questions[${i}].answers[${j}].text must be a string`
        );
      }
      const p = asInt(points);
      if (p === undefined || p < 0) {
        throw new Error(
          `questions.json: questions[${i}].answers[${j}].points must be a non-negative integer`
        );
      }

      return { text: aText.trim(), points: p };
    });

    return {
      id: id.trim(),
      category: category.trim(),
      text: text.trim(),
      answers,
    };
  });

  return { categories, questions };
}

function defaultQuestionsPath(): string {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  // src/questions.ts -> ../data/questions.json (works both in src and dist)
  return path.resolve(__dirname, "..", "data", "questions.json");
}

export function loadQuestions(
  filePath: string = defaultQuestionsPath()
): QuestionsApi {
  const json = fs.readFileSync(filePath, "utf-8");
  const parsed = JSON.parse(json) as unknown;
  const catalog = validateCatalog(parsed);

  const byId = new Map<string, CatalogQuestion>(
    catalog.questions.map((q) => [q.id, q])
  );

  return {
    getAllQuestions: () => catalog.questions,
    getQuestionById: (id: string) => byId.get(id),
    getCategories: () => catalog.categories,
  };
}
