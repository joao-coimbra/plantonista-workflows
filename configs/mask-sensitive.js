function maskSensitive(text) {
  return String(text ?? '')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\bBearer\s+[\w.~+/=-]+/gi, 'Bearer [token]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/\b(?:AIza|AQ\.)[\w-]{20,}/g, '[api_key]')
    .replace(/\bxox[a-z]-[\w-]{8,}/g, '[slack_token]')
    .replace(/\+\d{2}[\s-]?\(?\d{2}\)?[\s-]?9?\d{4}[\s-]?\d{4}\b/g, '[phone]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[cpf]')
    .replace(/(?:\(\d{2}\)\s?|\b\d{2}[\s-])9?\d{4}[\s-]?\d{4}\b/g, '[phone]');
}
