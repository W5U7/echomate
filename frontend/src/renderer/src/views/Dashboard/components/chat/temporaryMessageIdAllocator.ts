export interface TemporaryMessageIdAllocator {
  next: () => number
}

export function createTemporaryMessageIdAllocator(startAt = -1): TemporaryMessageIdAllocator {
  let nextId = startAt
  return {
    next: () => nextId--
  }
}
