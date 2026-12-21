import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCUMENTS_ROOT = path.join(ROOT, "tests", "uploads");
const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
const MAX_TEST_DOCUMENTS = 20;
const MAX_TEST_DOCUMENT_SIZE = 50 * 1024 * 1024;
const EXTENSIONS = new Set([".pdf", ".md", ".txt"]);

function assertTestId(testId) {
  if (typeof testId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,63}$/.test(testId)) {
    throw Object.assign(new Error("Identificador de teste inválido"), {
      statusCode: 400
    });
  }
}

function sanitizeFileName(input) {
  if (typeof input !== "string" || !input.trim()) {
    throw Object.assign(new Error("Informe o nome do documento"), { statusCode: 400 });
  }
  const basename = input.replace(/\\/g, "/").split("/").pop().trim();
  const extension = path.posix.extname(basename).toLowerCase();
  if (!EXTENSIONS.has(extension)) {
    throw Object.assign(new Error("Formato não permitido; use PDF, MD ou TXT"), {
      statusCode: 415
    });
  }
  const stem = path.posix.basename(basename, path.posix.extname(basename))
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "documento";
  return {
    originalName: basename.slice(0, 160).replace(/[\u0000-\u001f\u007f]/g, ""),
    storedName: `${randomUUID().slice(0, 8)}-${stem}${extension}`,
    extension
  };
}

function decodeContent(contentBase64) {
  if (typeof contentBase64 !== "string" ||
      contentBase64.length === 0 ||
      contentBase64.length % 4 !== 0) {
    throw Object.assign(new Error("Conteúdo do documento inválido ou muito grande"), {
      statusCode: 400
    });
  }
  const padding = contentBase64.endsWith("==") ? 2 :
    contentBase64.endsWith("=") ? 1 : 0;
  const decodedSize = contentBase64.length / 4 * 3 - padding;
  if (decodedSize > MAX_DOCUMENT_SIZE) {
    throw Object.assign(new Error("Conteúdo do documento inválido ou muito grande"), {
      statusCode: 413
    });
  }
  const content = Buffer.from(contentBase64, "base64");
  if (content.length === 0 || content.length > MAX_DOCUMENT_SIZE ||
      content.toString("base64") !== contentBase64) {
    throw Object.assign(new Error("Conteúdo do documento inválido ou muito grande"), {
      statusCode: 400
    });
  }
  return content;
}

async function ensureDocumentDirectory(testId) {
  await fs.mkdir(DOCUMENTS_ROOT, { recursive: true });
  const rootInfo = await fs.lstat(DOCUMENTS_ROOT);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new Error("Diretório de uploads inválido");
  }
  const directory = path.join(DOCUMENTS_ROOT, testId);
  await fs.mkdir(directory, { recursive: true });
  const directoryInfo = await fs.lstat(directory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error("Diretório de documentos do roteiro inválido");
  }
  return directory;
}

export async function saveTestDocument(testId, fileName, contentBase64) {
  assertTestId(testId);
  const content = decodeContent(contentBase64);
  const document = sanitizeFileName(fileName);
  if (document.extension === ".pdf" &&
      !content.subarray(0, 1024).includes(Buffer.from("%PDF-"))) {
    throw Object.assign(new Error("O conteúdo enviado não parece ser um PDF válido"), {
      statusCode: 400
    });
  }

  const directory = await ensureDocumentDirectory(testId);
  const entries = await fs.readdir(directory, { withFileTypes: true });
  let totalSize = 0;
  let documentCount = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const info = await fs.stat(path.join(directory, entry.name));
    totalSize += info.size;
    documentCount += 1;
  }
  if (documentCount >= MAX_TEST_DOCUMENTS ||
      totalSize + content.length > MAX_TEST_DOCUMENT_SIZE) {
    throw Object.assign(
      new Error("O roteiro permite até 20 documentos e 50 MB no total"),
      { statusCode: 413 }
    );
  }

  const filename = path.join(directory, document.storedName);
  await fs.writeFile(filename, content, { flag: "wx" });
  return {
    filename: document.storedName,
    originalName: document.originalName,
    size: content.length
  };
}

export async function resolveTestDocumentPath(testId, filename) {
  assertTestId(testId);
  if (typeof filename !== "string" ||
      !/^[0-9a-f]{8}-[a-z0-9_-]{1,64}\.(?:pdf|md|txt)$/.test(filename)) {
    throw new Error("Referência de documento inválida");
  }

  const directory = path.join(DOCUMENTS_ROOT, testId);
  try {
    const rootInfo = await fs.lstat(DOCUMENTS_ROOT);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
      throw new Error("Diretório de uploads inválido");
    }
    const directoryInfo = await fs.lstat(directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
      throw new Error("Diretório de documentos do roteiro inválido");
    }
    const filepath = path.join(directory, filename);
    const info = await fs.lstat(filepath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_DOCUMENT_SIZE) {
      throw new Error("Documento do roteiro inválido");
    }
    return filepath;
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("Documento do roteiro não encontrado; carregue-o pelo dashboard");
    }
    throw error;
  }
}
