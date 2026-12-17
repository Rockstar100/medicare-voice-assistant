import { MemoryVectorStore } from "@langchain/classic/vectorstores/memory";
import { Document } from "@langchain/core/documents";
import { getEmbeddings } from "./vector-store-helpers";
import fs from "fs";
import path from "path";

interface RetrievalResult {
  content: string;
  source: string;
  score: number;
}

let vectorStore: MemoryVectorStore | null = null;
let isInitializing = false;
let initPromise: Promise<void> | null = null;

export async function initializeVectorStore(): Promise<void> {
  // If already initialized, return immediately
  if (vectorStore) return;

  // If initialization is in progress, wait for it
  if (isInitializing && initPromise) {
    return initPromise;
  }

  // Start initialization
  isInitializing = true;
  initPromise = (async () => {
    try {
      console.log("Initializing vector store...");
      
      const knowledgeBasePath = path.join(process.cwd(), "knowledge-base");
      const files = fs.readdirSync(knowledgeBasePath);
      
      const documents: Document[] = [];
      
      for (const file of files) {
        if (file.endsWith(".txt")) {
          const filePath = path.join(knowledgeBasePath, file);
          const content = fs.readFileSync(filePath, "utf-8");
          
          // Split into smaller chunks for better retrieval
          const chunks = splitIntoChunks(content, 500);
          
          chunks.forEach((chunk, index) => {
            documents.push(
              new Document({
                pageContent: chunk,
                metadata: {
                  source: file.replace(".txt", ""),
                  chunkIndex: index,
                },
              })
            );
          });
        }
      }
      
      console.log(`Loaded ${documents.length} document chunks`);
      
      const embeddings = await getEmbeddings();
      vectorStore = await MemoryVectorStore.fromDocuments(documents, embeddings);
      
      console.log("Vector store initialized and cached successfully");
    } finally {
      isInitializing = false;
      initPromise = null;
    }
  })();

  return initPromise;
}

function splitIntoChunks(text: string, chunkSize: number): string[] {
  const chunks: string[] = [];
  const paragraphs = text.replace(/\r\n?/g, "\n").split(/\n\n+/);
  
  let currentChunk = "";
  
  for (const paragraph of paragraphs) {
    if (currentChunk.length + paragraph.length > chunkSize && currentChunk.length > 0) {
      chunks.push(currentChunk.trim());
      currentChunk = paragraph;
    } else {
      currentChunk += (currentChunk ? "\n\n" : "") + paragraph;
    }
  }
  
  if (currentChunk) {
    chunks.push(currentChunk.trim());
  }
  
  return chunks;
}

export async function retrieveRelevantContext(
  query: string,
  topK: number = 3
): Promise<RetrievalResult[]> {
  if (!vectorStore) {
    await initializeVectorStore();
  }
  
  const results = await vectorStore!.similaritySearchWithScore(query, topK);
  
  return results.map(([doc, score]) => ({
    content: doc.pageContent,
    source: doc.metadata.source,
    score: score,
  }));
}

export async function getVectorStore(): Promise<MemoryVectorStore> {
  if (!vectorStore) {
    await initializeVectorStore();
  }
  return vectorStore!;
}
