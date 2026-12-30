import { Paperclip, X } from 'lucide-react'

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Archivos elegidos antes de enviar, con botón para quitar cada uno. */
export function FileList({ files, onRemove, columns = 1 }: { files: File[]; onRemove: (index: number) => void; columns?: 1 | 2 }) {
  if (files.length === 0) return null
  return (
    <ul className={`grid gap-1.5 ${columns === 2 ? 'sm:grid-cols-2' : ''}`}>
      {files.map((file, index) => (
        <li key={`${file.name}-${file.size}-${file.lastModified}`} className="flex min-w-0 items-center gap-2 rounded-control border border-line bg-bg/40 py-1 pl-2.5 pr-1">
          <Paperclip size={14} className="shrink-0 text-muted" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{file.name}</span>
          <span className="data shrink-0 text-muted">{formatSize(file.size)}</span>
          <button type="button" className="btn-icon h-7 w-7 hover:text-danger" aria-label={`Quitar ${file.name}`} onClick={() => onRemove(index)}>
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  )
}
