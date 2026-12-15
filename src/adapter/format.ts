import type { Failure } from '../router/failure'

/** How a model's answer is written back to the client. */
export interface Format {
  response: (result: any, reasoning?: string) => object
  stream: () => {
    start: () => object[]
    part: (part: Record<string, any>) => object[]
    error: (failure: Failure) => object[]
  }
}
