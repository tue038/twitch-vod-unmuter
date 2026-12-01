// O código compartilhado com o Firefox usa a API `browser.*`. No Chrome (Manifest V3)
// a API `chrome.*` já devolve Promises, então basta apontar um nome para o outro.
if (typeof globalThis.browser === 'undefined' && typeof globalThis.chrome !== 'undefined') {
  globalThis.browser = globalThis.chrome;
}
