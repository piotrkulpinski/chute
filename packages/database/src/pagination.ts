/** One page of a list, counted from 1. */
export interface PageOptions {
  page: number
  perPage: number
}

/** The `skip` and `take` of a page. */
export function getPageArgs({ page, perPage }: PageOptions) {
  return { skip: (page - 1) * perPage, take: perPage }
}
