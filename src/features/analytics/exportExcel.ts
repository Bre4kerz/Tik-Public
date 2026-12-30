import { formatWorkDuration } from '../../shared/businessHours'
import { PRIORITY_LABELS, STATUS_LABELS, ticketFolio, type TicketPriority, type TicketStatus } from '../tickets/types'
import type { TicketAnalytics } from './calculations'

const COLORS = {
  navy: 'FF07101D',
  surface: 'FF0C1828',
  border: 'FF20364D',
  white: 'FFFFFFFF',
  text: 'FFE7EFF8',
  muted: 'FF8FA3B8',
  accent: 'FF23D3A2',
  blue: 'FF55A7FF',
  red: 'FFFF6F79',
  amber: 'FFF6BA50',
  violet: 'FFA98BFF',
  indigo: 'FF6C7BFF',
} as const

const STATUS_COLORS: Record<TicketStatus, string> = {
  open: COLORS.blue,
  in_progress: COLORS.accent,
  waiting_customer: COLORS.amber,
  scheduled: COLORS.indigo,
  resolved: COLORS.violet,
  closed: COLORS.muted,
}

const PRIORITY_COLORS: Record<TicketPriority, string> = {
  urgent: COLORS.red,
  high: COLORS.amber,
  normal: COLORS.blue,
  low: COLORS.muted,
}

function averageLabel(value: number | null): string {
  return value === null ? 'Sin datos' : formatWorkDuration(value)
}

function excelDuration(value: number | null): number | null {
  return value === null ? null : value / 1440
}

function reportRange(start: Date, end: Date): string {
  const format = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
  return `${format.format(start)} – ${format.format(end)}`
}

function createTrendChart(analytics: TicketAnalytics): string {
  const canvas = document.createElement('canvas')
  canvas.width = 1400
  canvas.height = 520
  const context = canvas.getContext('2d')
  if (!context) throw new Error('El navegador no pudo preparar la gráfica del reporte')

  context.fillStyle = '#0c1828'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#e7eff8'
  context.font = '700 27px Arial'
  context.fillText('Flujo de tickets por periodo', 55, 48)
  context.fillStyle = '#8fa3b8'
  context.font = '16px Arial'
  context.fillText('Recibidos frente a cerrados', 55, 75)

  const left = 70
  const right = 35
  const top = 110
  const bottom = 80
  const chartWidth = canvas.width - left - right
  const chartHeight = canvas.height - top - bottom
  const maxValue = Math.max(1, ...analytics.trend.flatMap(bucket => [bucket.created, bucket.closed]))

  context.font = '14px Arial'
  context.textAlign = 'right'
  for (let step = 0; step <= 4; step++) {
    const value = Math.round(maxValue * (4 - step) / 4)
    const y = top + chartHeight * step / 4
    context.strokeStyle = '#20364d'
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(left, y)
    context.lineTo(canvas.width - right, y)
    context.stroke()
    context.fillStyle = '#647b92'
    context.fillText(String(value), left - 12, y + 5)
  }

  const slotWidth = chartWidth / analytics.trend.length
  const barWidth = Math.min(28, Math.max(10, (slotWidth - 16) / 2))
  analytics.trend.forEach((bucket, index) => {
    const center = left + slotWidth * index + slotWidth / 2
    const createdHeight = bucket.created / maxValue * chartHeight
    const closedHeight = bucket.closed / maxValue * chartHeight
    context.fillStyle = '#55a7ff'
    context.fillRect(center - barWidth - 2, top + chartHeight - createdHeight, barWidth, createdHeight)
    context.fillStyle = '#23d3a2'
    context.fillRect(center + 2, top + chartHeight - closedHeight, barWidth, closedHeight)

    context.textAlign = 'center'
    context.font = '700 13px Arial'
    if (bucket.created) {
      context.fillStyle = '#b7d9f8'
      context.fillText(String(bucket.created), center - barWidth / 2 - 2, top + chartHeight - createdHeight - 8)
    }
    if (bucket.closed) {
      context.fillStyle = '#aef7e1'
      context.fillText(String(bucket.closed), center + barWidth / 2 + 2, top + chartHeight - closedHeight - 8)
    }
    context.fillStyle = '#8fa3b8'
    context.font = '13px Arial'
    context.fillText(bucket.label, center, canvas.height - 48)
  })

  context.textAlign = 'left'
  context.fillStyle = '#55a7ff'
  context.fillRect(55, canvas.height - 24, 22, 7)
  context.fillStyle = '#8fa3b8'
  context.fillText('Recibidos', 85, canvas.height - 15)
  context.fillStyle = '#23d3a2'
  context.fillRect(190, canvas.height - 24, 22, 7)
  context.fillStyle = '#8fa3b8'
  context.fillText('Cerrados', 220, canvas.height - 15)

  return canvas.toDataURL('image/png')
}

function styleTitle(sheet: { mergeCells: (range: string) => void; getCell: (address: string) => { value: unknown; fill: unknown; font: unknown; alignment: unknown }; getRow: (row: number) => { height: number } }, title: string, subtitle: string, endColumn: string) {
  sheet.mergeCells(`A1:${endColumn}2`)
  const titleCell = sheet.getCell('A1')
  titleCell.value = title
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.navy } }
  titleCell.font = { name: 'Aptos Display', size: 20, bold: true, color: { argb: COLORS.white } }
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' }
  sheet.getRow(1).height = 28
  sheet.getRow(2).height = 16
  sheet.mergeCells(`A3:${endColumn}3`)
  const subtitleCell = sheet.getCell('A3')
  subtitleCell.value = subtitle
  subtitleCell.font = { name: 'Aptos', size: 10, color: { argb: COLORS.muted } }
  subtitleCell.alignment = { vertical: 'middle', horizontal: 'left' }
}

export async function exportAnalyticsWorkbook(analytics: TicketAnalytics): Promise<void> {
  const ExcelJS = (await import('exceljs')).default
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Tik · Helpdesk'
  workbook.created = new Date()
  workbook.modified = new Date()
  workbook.subject = 'Indicadores y estadísticas de soporte'
  workbook.title = 'Reporte de soporte Tik'
  workbook.calcProperties.fullCalcOnLoad = true

  const summary = workbook.addWorksheet('Resumen', { properties: { tabColor: { argb: COLORS.accent } } })
  summary.views = [{ showGridLines: false, state: 'frozen', ySplit: 4 }]
  for (let column = 1; column <= 14; column++) summary.getColumn(column).width = column <= 6 ? 17 : 12
  styleTitle(summary, 'Reporte de soporte Tik', reportRange(analytics.start, analytics.end), 'N')

  summary.addTable({
    name: 'ResumenIndicadores', ref: 'A5', headerRow: true,
    style: { theme: 'TableStyleMedium4', showRowStripes: true },
    columns: [{ name: 'Indicador', filterButton: false }, { name: 'Valor', filterButton: false }, { name: 'Detalle', filterButton: false }],
    rows: [
      ['Tickets recibidos', analytics.total, `${analytics.active} activos`],
      ['Tickets terminados', analytics.completed, `${analytics.total ? Math.round(analytics.completed / analytics.total * 100) : 0}% del periodo`],
      ['Primera atención promedio', averageLabel(analytics.averageResponseMinutes), `${Math.round(analytics.responseCoverage)}% atendidos`],
      ['Resolución promedio', averageLabel(analytics.averageResolutionMinutes), 'Hasta resolver'],
      ['Cierre promedio', averageLabel(analytics.averageCloseMinutes), 'Hasta cerrar'],
      ['Objetivo de atención', `${Math.round(analytics.responseWithinTarget)}%`, 'Dentro del objetivo'],
      ['Sin atender', analytics.unanswered, `${analytics.overdueUnanswered} vencidos`],
    ],
  })

  summary.addTable({
    name: 'ResumenEstados', ref: 'E5', headerRow: true,
    style: { theme: 'TableStyleMedium4', showRowStripes: true },
    columns: [{ name: 'Estado', filterButton: false }, { name: 'Tickets', filterButton: false }],
    rows: (Object.keys(STATUS_LABELS) as TicketStatus[]).map(status => [STATUS_LABELS[status], analytics.statuses[status]]),
  })
  summary.addTable({
    name: 'ResumenPrioridades', ref: 'E13', headerRow: true,
    style: { theme: 'TableStyleMedium4', showRowStripes: true },
    columns: [{ name: 'Prioridad', filterButton: false }, { name: 'Tickets', filterButton: false }],
    rows: (['urgent', 'high', 'normal', 'low'] as TicketPriority[]).map(priority => [PRIORITY_LABELS[priority], analytics.priorities[priority]]),
  })

  const chartImageId = workbook.addImage({ base64: createTrendChart(analytics), extension: 'png' })
  summary.addImage(chartImageId, { tl: { col: 6.25, row: 4.15 }, ext: { width: 700, height: 300 } })

  const trendStartRow = 20
  summary.addTable({
    name: 'TendenciaPeriodos', ref: `A${trendStartRow}`, headerRow: true,
    style: { theme: 'TableStyleMedium4', showRowStripes: true },
    columns: [
      { name: 'Periodo', filterButton: true }, { name: 'Recibidos', filterButton: true },
      { name: 'Cerrados', filterButton: true }, { name: 'Balance', filterButton: true },
      { name: 'Respuesta promedio', filterButton: true },
    ],
    rows: analytics.trend.map(bucket => [
      bucket.label, bucket.created, bucket.closed, bucket.created - bucket.closed,
      excelDuration(bucket.averageResponseMinutes),
    ]),
  })
  summary.getColumn(5).numFmt = '[h]" h "mm" min"'

  const tickets = workbook.addWorksheet('Tickets', { properties: { tabColor: { argb: COLORS.blue } } })
  tickets.views = [{ state: 'frozen', ySplit: 1, showGridLines: false }]
  tickets.addTable({
    name: 'DetalleTickets', ref: 'A1', headerRow: true,
    style: { theme: 'TableStyleMedium2', showRowStripes: true },
    columns: [
      'Folio', 'Creado', 'Cliente', 'Contacto', 'Prioridad', 'Estado', 'Responsable',
      'Primera atención', 'Resolución', 'Cierre', 'Asunto',
    ].map(name => ({ name, filterButton: true })),
    rows: analytics.tickets.map(ticket => [
      ticketFolio(ticket.ticket_number), new Date(ticket.created_at), ticket.client?.name ?? 'Cliente no disponible',
      ticket.requester?.name || ticket.requester?.email || 'Sin contacto', PRIORITY_LABELS[ticket.priority], STATUS_LABELS[ticket.status],
      ticket.assignee?.display_name || ticket.assignee?.email || 'Sin asignar', excelDuration(ticket.firstResponseMinutes),
      excelDuration(ticket.resolutionMinutes), excelDuration(ticket.closeMinutes), ticket.subject,
    ]),
  })
  ;[14, 20, 30, 25, 14, 18, 24, 18, 18, 18, 48].forEach((width, index) => { tickets.getColumn(index + 1).width = width })
  tickets.getColumn(2).numFmt = 'dd/mm/yyyy hh:mm'
  for (const column of [8, 9, 10]) tickets.getColumn(column).numFmt = '[h]" h "mm" min"'
  tickets.getColumn(11).alignment = { wrapText: true, vertical: 'top' }
  analytics.tickets.forEach((ticket, index) => {
    const row = tickets.getRow(index + 2)
    row.height = 22
    for (const [column, color] of [[5, PRIORITY_COLORS[ticket.priority]], [6, STATUS_COLORS[ticket.status]]] as const) {
      const cell = row.getCell(column)
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } }
      cell.font = { bold: true, color: { argb: COLORS.navy } }
      cell.alignment = { horizontal: 'center', vertical: 'middle' }
    }
  })

  const addPerformanceSheet = (name: string, tableName: string, rows: TicketAnalytics['agents']) => {
    const sheet = workbook.addWorksheet(name, { properties: { tabColor: { argb: COLORS.violet } } })
    sheet.views = [{ state: 'frozen', ySplit: 1, showGridLines: false }]
    sheet.addTable({
      name: tableName, ref: 'A1', headerRow: true,
      style: { theme: 'TableStyleMedium4', showRowStripes: true },
      columns: ['Nombre', 'Tickets', 'Terminados', 'Efectividad', 'Primera atención', 'Resolución'].map(columnName => ({ name: columnName, filterButton: true })),
      rows: rows.map(row => [
        row.name, row.tickets, row.completed, row.completionRate / 100,
        excelDuration(row.averageResponseMinutes), excelDuration(row.averageResolutionMinutes),
      ]),
    })
    ;[34, 14, 14, 16, 20, 20].forEach((width, index) => { sheet.getColumn(index + 1).width = width })
    sheet.getColumn(4).numFmt = '0%'
    sheet.getColumn(5).numFmt = '[h]" h "mm" min"'
    sheet.getColumn(6).numFmt = '[h]" h "mm" min"'
    return sheet
  }
  addPerformanceSheet('Agentes', 'RendimientoAgentes', analytics.agents)
  addPerformanceSheet('Clientes', 'RendimientoClientes', analytics.clients)

  const buffer = await workbook.xlsx.writeBuffer()
  const blob = new Blob([buffer as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `tik-reporte-${new Date().toISOString().slice(0, 10)}.xlsx`
  link.click()
  URL.revokeObjectURL(url)
}
