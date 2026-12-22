#!/usr/bin/env python3
"""R7.2 SYNTHETIC passport data pages for automated tests. Every name, number and date is invented; each image carries the words
"SYNTHETIC TEST SPECIMEN - NOT A REAL DOCUMENT". No real passport image is ever used or stored in the repository.
MRZ lines are built exactly like ICAO Doc 9303 TD3 (check digits computed here). Font: DejaVu Sans Mono (free licence);
real passports use OCR-B, so field results on real documents must still be confirmed by manual tests on phones.
Usage: python3 generate.py <out_dir>   ->  <name>.jpg/.png/.pdf + manifest.json (expected fields)"""
import json, os, sys, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance

W = [7, 3, 1]
def cd(s):
    v = lambda c: 0 if c == '<' else (ord(c) - 48 if c.isdigit() else ord(c) - 55)
    return str(sum(v(c) * W[i % 3] for i, c in enumerate(s)) % 10)
def pad(s, n): return (s + '<' * n)[:n]
def mrz(p):
    nm = p['surname'].upper().replace(' ', '<').replace('-', '<') + '<<' + p['given'].upper().replace(' ', '<').replace('-', '<')
    l1 = pad('P<' + pad(p['issuer'], 3) + nm, 44)
    doc = pad(p['number'], 9); b = p['birth'].replace('-', '')[2:]; e = p['expiry'].replace('-', '')[2:]; opt = pad(p.get('personal', ''), 14)
    part = doc + cd(doc) + pad(p['nat'], 3) + b + cd(b) + p['sex'] + e + cd(e) + opt + (cd(opt) if p.get('personal') else '<')
    l2 = part + cd(part[0:10] + part[13:20] + part[21:43])
    if p.get('tamper'): l2 = l2[:19] + str((int(l2[19]) + 3) % 10) + l2[20:]
    return l1, l2

MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'; SANS = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'; BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
def page(p):
    w, h = 1250, 880
    img = Image.new('RGB', (w, h), (236, 232, 218)); d = ImageDraw.Draw(img)
    rnd = random.Random(p['name'])
    for _ in range(140):   # light guilloche-like background lines
        x0, y0 = rnd.randint(0, w), rnd.randint(0, h); d.line([(x0, y0), (x0 + rnd.randint(-300, 300), y0 + rnd.randint(-80, 80))], fill=(214, 206, 188), width=1)
    f = lambda s, b=False: ImageFont.truetype(BOLD if b else SANS, s)
    d.text((40, 24), p['country_title'], font=f(34, True), fill=(40, 40, 70))
    d.text((40, 70), 'SYNTHETIC TEST SPECIMEN - NOT A REAL DOCUMENT', font=f(22, True), fill=(170, 30, 30))
    d.rectangle([40, 130, 330, 500], fill=(205, 200, 190), outline=(120, 120, 120)); d.text((115, 300), 'PHOTO', font=f(30), fill=(130, 130, 130))
    rows = [('Type / Code', 'P   ' + p['issuer']), ('Passport No.', p['number']), ('Surname', p['surname'].upper()), ('Given names', p['given'].upper()),
            ('Nationality', p['nat_title']), ('Date of birth', p['birth']), ('Sex', p['sex'] if p['sex'] != '<' else 'X'), ('Date of expiry', p['expiry'])]
    y = 130
    for k, v in rows:
        d.text((370, y), k, font=f(18), fill=(90, 90, 90)); d.text((370, y + 22), v, font=f(26, True), fill=(20, 20, 30)); y += 58
    l1, l2 = mrz(p); mf = ImageFont.truetype(MONO, 43)   # 44 characters across the page width, like a real TD3
    d.rectangle([0, 700, w, h], fill=(244, 241, 230))
    d.text((30, 716), l1, font=mf, fill=(15, 15, 20)); d.text((30, 786), l2, font=mf, fill=(15, 15, 20))
    return img, (l1, l2)

def variant(img, v):
    if v == 'rot180': return img.rotate(180, expand=True)
    if v == 'rot90': return img.rotate(90, expand=True)
    if v == 'blur': return img.filter(ImageFilter.GaussianBlur(6))
    if v == 'soft': return img.filter(ImageFilter.GaussianBlur(1.2))
    if v == 'photo':   # phone-like: slight tilt, dimmer, noise, inside a darker table background
        bg = Image.new('RGB', (1500, 1150), (70, 64, 58)); t = img.rotate(-3, expand=True, fillcolor=(70, 64, 58)); bg.paste(t, (110, 90))
        bg = ImageEnhance.Brightness(bg).enhance(0.85); px = bg.load(); r = random.Random(7)
        for _ in range(60000): x, y = r.randrange(bg.width), r.randrange(bg.height); c = px[x, y]; n = r.randint(-25, 25); px[x, y] = tuple(max(0, min(255, a + n)) for a in c)
        return bg
    if v == 'glare':
        g = img.copy(); d = ImageDraw.Draw(g, 'RGBA')
        for r_ in range(220, 0, -20): d.ellipse([500 - r_, 780 - r_ // 2, 500 + r_, 780 + r_ // 2], fill=(255, 255, 255, 34))
        return g
    if v == 'lowcontrast': return ImageEnhance.Contrast(img).enhance(0.45)
    return img

SET = [
  dict(name='iq-standard', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='AL-HASHIMI', given='MOHAMMED ALI', number='A12345678', birth='1985-03-14', sex='M', expiry='2031-07-01'),
  dict(name='ir-standard', country_title='ISLAMIC REPUBLIC OF IRAN', issuer='IRN', nat='IRN', nat_title='IRANIAN', surname='HOSSEINI', given='ZAHRA', number='K87654321', birth='1992-11-02', sex='F', expiry='2029-02-20'),
  dict(name='tr-standard', country_title='REPUBLIC OF TURKIYE', issuer='TUR', nat='TUR', nat_title='TURKISH', surname='YILMAZ', given='AYSE NUR', number='U12345678', birth='1978-06-30', sex='F', expiry='2033-09-15'),
  dict(name='iq-long-name', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='ABDULRAHMAN AL-MUSAWI AL-BAGHDADI', given='MUHAMMAD HUSSEIN ABDULAMEER', number='B98765432', birth='1969-01-25', sex='M', expiry='2030-12-31'),
  dict(name='ir-child', country_title='ISLAMIC REPUBLIC OF IRAN', issuer='IRN', nat='IRN', nat_title='IRANIAN', surname='HOSSEINI', given='ALI', number='K11223344', birth='2018-09-10', sex='M', expiry='2028-05-05'),
  dict(name='iq-infant', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='AL-HASHIMI', given='FATIMA', number='A55667788', birth='2025-12-01', sex='F', expiry='2030-12-01'),
  dict(name='iq-expired', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='KAREEM', given='SARA', number='A00011122', birth='1990-04-04', sex='F', expiry='2024-04-03'),
  dict(name='de-letter-code', country_title='FEDERAL REPUBLIC OF GERMANY', issuer='D', nat='D', nat_title='GERMAN', surname='MUELLER', given='JONAS', number='C01X00T47', birth='1988-08-08', sex='M', expiry='2032-01-10'),
  dict(name='stateless-tr-issued', country_title='REPUBLIC OF TURKIYE', issuer='TUR', nat='XXA', nat_title='STATELESS', surname='HASSAN', given='OMAR', number='T00445566', birth='1995-05-15', sex='M', expiry='2027-03-03'),
  dict(name='tampered-check-digit', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='NOURI', given='HUDA', number='A99887766', birth='1987-07-07', sex='F', expiry='2031-01-01', tamper=True),
  dict(name='iq-photo', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='JABBAR', given='KARAR', number='A31415926', birth='1999-02-28', sex='M', expiry='2032-06-30', variant='photo'),
  dict(name='ir-rot180', country_title='ISLAMIC REPUBLIC OF IRAN', issuer='IRN', nat='IRN', nat_title='IRANIAN', surname='RAHIMI', given='REZA', number='K24681357', birth='1983-10-12', sex='M', expiry='2030-10-11', variant='rot180'),
  dict(name='tr-rot90', country_title='REPUBLIC OF TURKIYE', issuer='TUR', nat='TUR', nat_title='TURKISH', surname='KAYA', given='EMRE', number='U98761234', birth='1991-12-24', sex='M', expiry='2031-12-23', variant='rot90'),
  dict(name='iq-soft-focus', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='SALIM', given='NOOR', number='A27182818', birth='2001-03-03', sex='F', expiry='2033-03-02', variant='soft'),
  dict(name='iq-low-contrast', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='TAHA', given='YOUSIF', number='A16180339', birth='1975-05-05', sex='M', expiry='2029-05-04', variant='lowcontrast'),
  dict(name='iq-glare', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='HAMID', given='ZAINAB', number='A14142135', birth='1993-09-09', sex='F', expiry='2031-09-08', variant='glare'),
  dict(name='iq-blurred', country_title='REPUBLIC OF IRAQ', issuer='IRQ', nat='IRQ', nat_title='IRAQI', surname='FADHIL', given='MUSTAFA', number='A17320508', birth='1980-01-01', sex='M', expiry='2030-01-01', variant='blur', expect='fail'),
]
def main(out):
    os.makedirs(out, exist_ok=True); man = []
    for p in SET:
        img, (l1, l2) = page(p); img = variant(img, p.get('variant'))
        fmt = 'png' if p['name'] in ('ir-standard', 'de-letter-code') else 'jpg'
        fn = p['name'] + '.' + fmt; img.convert('RGB').save(os.path.join(out, fn), quality=88 if fmt == 'jpg' else None)
        man.append({ 'file': fn, 'name': p['name'], 'mrz': [l1, l2], 'variant': p.get('variant'), 'expect': p.get('expect', 'tampered' if p.get('tamper') else 'ok'),
          'fields': { 'lastName': p['surname'].upper().replace('-', ' '), 'firstName': p['given'].upper().replace('-', ' '), 'documentNumber': p['number'], 'birthDate': p['birth'], 'documentExpiry': p['expiry'],
            'gender': {'M': 'MALE', 'F': 'FEMALE'}.get(p['sex']), 'issuerCode': p['issuer'], 'nationalityCode': p['nat'] } })
    # single-page PDF of a page, a non-passport picture, a corrupted file, a too-small picture
    img, (l1, l2) = page(SET[2]); img.convert('RGB').save(os.path.join(out, 'tr-scan.pdf'), 'PDF', resolution=150)
    man.append({ 'file': 'tr-scan.pdf', 'name': 'tr-scan-pdf', 'mrz': [l1, l2], 'expect': 'ok', 'fields': man[2]['fields'] })
    Image.new('RGB', (1200, 800), (120, 160, 200)).save(os.path.join(out, 'not-a-passport.jpg'), quality=85); man.append({ 'file': 'not-a-passport.jpg', 'name': 'not-a-passport', 'expect': 'no_mrz' })
    with open(os.path.join(out, 'corrupted.jpg'), 'wb') as fh: fh.write(b'\xff\xd8\xff\xe0' + os.urandom(3000))
    man.append({ 'file': 'corrupted.jpg', 'name': 'corrupted', 'expect': 'rejected' })
    with open(os.path.join(out, 'renamed-text.png'), 'wb') as fh: fh.write(b'this is not an image at all\n' * 50)
    man.append({ 'file': 'renamed-text.png', 'name': 'renamed-text', 'expect': 'rejected' })
    Image.new('RGB', (300, 200), (255, 255, 255)).save(os.path.join(out, 'too-small.png')); man.append({ 'file': 'too-small.png', 'name': 'too-small', 'expect': 'rejected' })
    json.dump(man, open(os.path.join(out, 'manifest.json'), 'w'), indent=1); print(len(man), 'files in', out)
if __name__ == '__main__': main(sys.argv[1] if len(sys.argv) > 1 else '/tmp/passports')
