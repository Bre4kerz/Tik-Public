import type { TopographyProps } from './Topography'

// La topografía animada del login, compartida con el modo pantalla
// (WallboardPage), que la usa de fondo para que sus tarjetas de vidrio
// desenfoquen exactamente lo mismo que la caja del login. Es un objeto de
// módulo (referencia estable) a propósito: Topography recrea su lienzo WebGL
// si cambian sus props.
export const LOGIN_TOPOGRAPHY: TopographyProps = {
  lowColor: '#2729ff',
  midColor: '#16cacc',
  highColor: '#FFFFFF',
  speed: 0.35,
  morphAmount: 2.6,
  morphSpeed: 0.05,
  bands: 2.5,
  thickness: 0.01,
  scale: 1.35,
  pixelSize: 6,
  glow: 1,
  colorMode: 'elevation',
  contrast: 3,
  brightness: 1.6,
  fillBands: false,
  opacity: 1,
  grain: true,
  grainIntensity: 0.05,
  mouseInteraction: true,
  mouseRadius: 0.3,
  mouseStrength: 0.4,
}
