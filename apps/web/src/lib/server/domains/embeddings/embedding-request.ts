/** Titan G1 always returns 1,536 values and rejects an explicit dimensions field. */
export function embeddingRequest(model: string, input: string) {
  if (model === 'bedrock/amazon.titan-embed-text-v1') return { model, input }
  return { model, input, dimensions: 1536 }
}
