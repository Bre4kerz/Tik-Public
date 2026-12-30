import './boring.css'

// Modo "Boring": la interfaz anterior, plana y clara. Todo el cambio es CSS
// sobre <html data-boring>; aquí solo se prende, se apaga y se recuerda.
const KEY = 'boring'
try {
  if (localStorage.getItem(KEY) === '1') document.documentElement.setAttribute('data-boring', '')
} catch { /* almacenamiento no disponible */ }

export default function BoringButton() {
  return (
    <button
      type="button"
      className="menu-item boring-btn"
      onClick={() => localStorage.setItem(KEY, document.documentElement.toggleAttribute('data-boring') ? '1' : '0')}
    >
      <span className="w-[15px] text-center leading-none" aria-hidden="true">🥱</span>
      Modo Boring
    </button>
  )
}
