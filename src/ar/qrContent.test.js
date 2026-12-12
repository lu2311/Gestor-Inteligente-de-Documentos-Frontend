import { describe, expect, it } from 'vitest';
import { buildInternalQrContent, isUuid, parseQrContent } from './qrContent.js';

const UUID = '123e4567-e89b-42d3-a456-426614174000';

describe('isUuid / buildInternalQrContent', () => {
  it('valida UUIDs y rechaza otros formatos', () => {
    expect(isUuid(UUID)).toBe(true);
    expect(isUuid(UUID.toUpperCase())).toBe(true);
    expect(isUuid('123e4567e89b42d3a456426614174000')).toBe(false);
    expect(isUuid('')).toBe(false);
    expect(isUuid(null)).toBe(false);
  });

  it('construye el formato interno inequívoco y valida la entrada', () => {
    expect(buildInternalQrContent(UUID)).toBe(`GID-DOC:${UUID}`);
    expect(() => buildInternalQrContent('no-es-uuid')).toThrow();
  });
});

describe('parseQrContent — documentos internos', () => {
  it('acepta el prefijo GID-DOC: con UUID', () => {
    expect(parseQrContent(`GID-DOC:${UUID}`)).toEqual({
      kind: 'internal-document',
      documentId: UUID,
      format: 'prefix',
    });
  });

  it('acepta JSON gestor-documento con documentId válido', () => {
    const raw = JSON.stringify({ type: 'gestor-documento', documentId: UUID });
    expect(parseQrContent(raw)).toEqual({
      kind: 'internal-document',
      documentId: UUID,
      format: 'json',
    });
  });

  it('rechaza GID-DOC: con UUID inválido en vez de consultar IDs arbitrarios', () => {
    expect(parseQrContent('GID-DOC:../etc/passwd').kind).toBe('invalid');
    expect(parseQrContent('GID-DOC:123').kind).toBe('invalid');
  });

  it('rechaza JSON interno con documentId no-UUID', () => {
    const raw = JSON.stringify({ type: 'gestor-documento', documentId: 'cualquiera' });
    expect(parseQrContent(raw).kind).toBe('invalid');
  });

  it('JSON ajeno o corrupto se trata como texto, nunca como documento', () => {
    expect(parseQrContent('{"type":"otro","documentId":"x"}').kind).toBe('text');
    expect(parseQrContent('{json roto').kind).toBe('text');
  });

  it('un UUID desnudo es TEXTO: sin prefijo no se consulta el backend', () => {
    expect(parseQrContent(UUID)).toEqual({ kind: 'text', text: UUID });
  });
});

describe('parseQrContent — URLs y esquemas', () => {
  it('acepta https: y expone hostname (sin auto-navegación: el llamador decide)', () => {
    const res = parseQrContent('https://example.com/doc?id=1');
    expect(res.kind).toBe('url');
    expect(res.hostname).toBe('example.com');
  });

  it('rechaza esquemas peligrosos o no https', () => {
    for (const raw of [
      'javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'http://inseguro.example.com',
      'file:///etc/passwd',
      'intent://scan#Intent;scheme=zxing;end',
      'ftp://example.com/x',
    ]) {
      expect(parseQrContent(raw).kind, raw).toBe('invalid');
    }
  });

  it('rechaza URLs https con credenciales incrustadas', () => {
    expect(parseQrContent('https://user:pass@example.com/').kind).toBe('invalid');
  });
});

describe('parseQrContent — resto', () => {
  it('vCard se clasifica como contacto de solo lectura', () => {
    const res = parseQrContent('BEGIN:VCARD\nVERSION:3.0\nFN:Ana Pérez\nEND:VCARD');
    expect(res.kind).toBe('contact');
  });

  it('rechaza vacío, controles y contenido excesivo', () => {
    expect(parseQrContent('').kind).toBe('invalid');
    expect(parseQrContent('   ').kind).toBe('invalid');
    expect(parseQrContent('a\u0007b').kind).toBe('invalid');
    expect(parseQrContent('x'.repeat(3000)).kind).toBe('invalid');
    expect(parseQrContent(null).kind).toBe('invalid');
  });
});
