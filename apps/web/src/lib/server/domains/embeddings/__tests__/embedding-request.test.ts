import { describe, expect, it } from 'vitest'
import { embeddingRequest } from '../embedding-request'

describe('embedding request dimensions', () => {
  it('omits the field Bedrock rejects for fixed-width Titan G1', () => {
    const model = 'bedrock/amazon.titan-embed-text-v1'
    expect(embeddingRequest(model, 'feedback')).toStrictEqual({ model, input: 'feedback' })
  })

  it('requests the database width for models with configurable dimensions', () => {
    expect(embeddingRequest('text-embedding-3-large', 'feedback').dimensions).toBe(1536)
  })
})
