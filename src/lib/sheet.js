// Steps 5-7: 4 x 6 inch print sheet, photo arrangement and thin borders.
import { makeCanvas, ctx2d, DPI } from './imageOps'
import { PHOTO_W, PHOTO_H } from './passport'

export const SHEET_W = 4 * DPI
export const SHEET_H = 6 * DPI
const BORDER = Math.max(2, Math.round(DPI / 200)) // ~0.13 mm: a very fine cutting line

/**
 * Same layout as the studio's examples: 4 x 6 inch portrait sheet, photos turned
 * sideways (head to the left), 2 columns x 4 rows.
 *  8pp: whole sheet.   4pp: top two rows, bottom left empty.
 * `photos`: one finished photo per place, in order (different people are fine).
 */
export function buildPassportSheet(photos) {
  const sheet = makeCanvas(SHEET_W, SHEET_H)
  const g = ctx2d(sheet)
  g.fillStyle = '#fff'
  g.fillRect(0, 0, SHEET_W, SHEET_H)

  const slotW = PHOTO_H // rotated: 1.7 in wide
  const slotH = PHOTO_W // rotated: 1.3 in tall
  const gap = Math.round(0.12 * DPI)
  const cols = 2
  const rows = 4
  const x0 = Math.round((SHEET_W - (cols * slotW + (cols - 1) * gap)) / 2)
  const y0 = Math.round((SHEET_H - (rows * slotH + (rows - 1) * gap)) / 2)

  g.imageSmoothingEnabled = false
  photos.forEach((photo, i) => {
    const r = Math.floor(i / cols)
    const c = i % cols
    const x = x0 + c * (slotW + gap)
    const y = y0 + r * (slotH + gap)
    g.save()
    g.translate(x, y + slotH)
    g.rotate(-Math.PI / 2) // head points left
    g.drawImage(photo, 0, 0, PHOTO_W, PHOTO_H)
    g.restore()
    g.fillStyle = '#111'
    g.fillRect(x - BORDER, y - BORDER, slotW + 2 * BORDER, BORDER)
    g.fillRect(x - BORDER, y + slotH, slotW + 2 * BORDER, BORDER)
    g.fillRect(x - BORDER, y, BORDER, slotH)
    g.fillRect(x + slotW, y, BORDER, slotH)
  })
  return sheet
}
