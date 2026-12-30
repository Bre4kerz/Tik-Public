const PAGE_SIZE = 1000

type Page = { data: unknown[] | null; error: { message: string } | null }

/** Supabase regresa máximo 1000 filas por consulta: pide páginas hasta traer todas. La consulta debe llevar un orden único. */
export async function fetchAll<T>(query: (from: number, to: number) => PromiseLike<Page>): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await query(from, from + PAGE_SIZE - 1)
    if (error) return { data: rows, error }
    rows.push(...(data ?? []) as T[])
    if ((data ?? []).length < PAGE_SIZE) return { data: rows, error: null }
  }
}
