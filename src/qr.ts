// A QR code as an SVG, made here (no request to anybody): the helper's page shows the link of an invitation with it.
import qrcode from 'qrcode-generator'

export function qrSvg(text: string): string {
  const code = qrcode(0, 'M')
  code.addData(text)
  code.make()
  return code.createSvgTag({ cellSize: 4, margin: 0, scalable: true })
}
