#!/usr/bin/env python3
"""R7.2.1 realistic SYNTHETIC passport photos for the OCR accuracy test. Nothing here is a real document or a real person:
every name and number is invented, every page says "SYNTHETIC TEST SPECIMEN - NOT A REAL DOCUMENT". Output goes to a temp folder
given on the command line and is never committed.

Each case renders a TD3 data page (125 x 88 mm at 10 px/mm) with the MRZ in OCR-B at the ICAO pitch (2.54 mm), a bilingual printed
zone (Arabic or Persian + English, like Iraqi / Iranian passports, or English only), a fine security background, a photo box; then
simulates a phone photo: the page lies on a textured table, seen with perspective and rotation, at 4032 x 3024 (or portrait), with
uneven light, a hard shadow, glare, defocus / motion blur, low light noise and JPEG compression.

  python3 generate_photos.py OUTDIR [COUNT] [SEED]      -> OUTDIR/*.jpg + OUTDIR/photos.json (expected fields per image)
Needs: Pillow (with raqm), numpy, opencv-python; fonts: OCR-B (Debian fonts-ocr-b) and Vazirmatn (server/tickets/fonts).
"""
import json, math, os, random, sys
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
OCRB = next((p for p in ['/usr/share/fonts/opentype/ocr-b/OCRB.otf', os.path.join(HERE, 'OCRB.otf')] if os.path.exists(p)), None)
VAZ = os.path.join(ROOT, 'server', 'tickets', 'fonts', 'Vazirmatn-Regular.ttf'); VAZB = os.path.join(ROOT, 'server', 'tickets', 'fonts', 'Vazirmatn-Bold.ttf')
SANS = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'; SANSB = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

def val(c): return 0 if c == '<' else int(c) if c.isdigit() else ord(c) - 55
def cd(s): return str(sum(val(c) * (7, 3, 1)[i % 3] for i, c in enumerate(s)) % 10)
def pad(s, n): return (s + '<' * n)[:n]
def mrz(p):
    name = p['surname'].replace(' ', '<').replace('-', '<') + '<<' + p['given'].replace(' ', '<').replace('-', '<')
    l1 = pad('P<' + pad(p['issuer'], 3) + name, 44)
    num = pad(p['number'], 9); b = p['birth'].replace('-', '')[2:]; e = p['expiry'].replace('-', '')[2:]; opt = pad(p.get('personal', ''), 14)
    part = num + cd(num) + pad(p['nat'], 3) + b + cd(b) + p['sex'] + e + cd(e) + opt + cd(opt)
    l2 = part + cd(part[0:10] + part[13:20] + part[21:43])
    return l1, l2

SURN = ['AL ZUBAIDI', 'AL HASHIMI', 'KAREEM', 'AL MUSAWI', 'HOSSEINI', 'RAHIMI', 'MOHAMMADI', 'AL JUBOURI', 'AL SAADI', 'YILMAZ', 'KAYA', 'TAHA', 'ABDULLAH', 'AL KHAFAJI',
        'NAJAFI', 'SHIRAZI', 'AL TAMIMI', 'ABBAS', 'ZADEH', 'GHOLAMI', 'AL DULAIMI', 'MUELLER', 'SMITH', 'AL AMIRI', 'ABDULRAHMAN AL MUSAWI AL BAGHDADI']
GIVEN = ['ADI', 'ALI', 'ZAHRA', 'MOHAMMED ALI', 'FATIMA', 'HUSSEIN', 'MARYAM', 'REZA', 'AHMED KHALID', 'SARA', 'MUSTAFA', 'NOOR', 'ZAINAB', 'AYSE NUR', 'EMRE',
         'ABBAS', 'HASAN', 'MAHDI', 'LAYLA', 'OMAR', 'YOUSIF', 'KARRAR', 'MUHAMMAD HUSSEIN ABDULAMEER', 'SEYED MOHAMMAD REZA', 'JONAS', 'ELI']
LAYOUT = {  # issuer -> (country title, local language, number pattern)
  'IRQ': ('REPUBLIC OF IRAQ', 'جمهورية العراق', 'ar', lambda r: r.choice('ABG') + ''.join(r.choice('0123456789') for _ in range(8))),
  'IRQ_OLD': ('REPUBLIC OF IRAQ', 'جمهورية العراق', 'ar', lambda r: r.choice('GHS') + ''.join(r.choice('0123456789') for _ in range(7))),
  'IRN': ('ISLAMIC REPUBLIC OF IRAN', 'جمهوری اسلامی ایران', 'fa', lambda r: r.choice('KXZ') + ''.join(r.choice('0123456789') for _ in range(8))),
  'IRN_OLD': ('ISLAMIC REPUBLIC OF IRAN', 'جمهوری اسلامی ایران', 'fa', lambda r: r.choice('HJ') + ''.join(r.choice('0123456789') for _ in range(8))),
  'TUR': ('REPUBLIC OF TURKIYE', None, None, lambda r: 'U' + ''.join(r.choice('0123456789') for _ in range(8))),
  'D': ('FEDERAL REPUBLIC OF GERMANY', None, None, lambda r: ''.join(r.choice('CFGHJKLMNPRTVWXYZ0123456789') for _ in range(9))),
  'GBR': ('UNITED KINGDOM', None, None, lambda r: ''.join(r.choice('0123456789') for _ in range(9))),
}
LABELS = {'ar': ('اللقب', 'الاسم', 'الجنسية', 'تاريخ الولادة', 'تاريخ النفاذ', 'رقم الجواز', 'الجنس'), 'fa': ('نام خانوادگی', 'نام', 'ملیت', 'تاریخ تولد', 'تاریخ انقضا', 'شماره گذرنامه', 'جنسیت')}
MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
NAT_T = {'IRQ': 'IRAQI', 'IRN': 'IRANIAN', 'TUR': 'TURKISH', 'D': 'DEUTSCH', 'GBR': 'BRITISH CITIZEN', 'XXA': 'STATELESS'}

def font(path, size): return ImageFont.truetype(path, size)
def page(p, r):
    W, H = 1250, 880; im = Image.new('RGB', (W, H), (238, 236, 226)); d = ImageDraw.Draw(im)
    tint = r.choice([(198, 214, 236), (214, 232, 214), (236, 214, 214), (226, 226, 238)])
    for k in range(0, H, 3):   # security background: fine waves
        d.line([(x, k + 6 * math.sin(x / (18 + k % 7) + k)) for x in range(0, W, 25)], fill=tuple(int(c * 0.98) for c in tint), width=1)
    for k in range(14):
        cx, cy, rr = r.randint(0, W), r.randint(0, 650), r.randint(60, 220); d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=tint, width=1)
    lay = LAYOUT[p['layout']]; title_en, title_loc, lang = lay[0], lay[1], lay[2]
    d.text((260, 18), title_en, font=font(SANSB, 30), fill=(40, 40, 70))
    if title_loc: d.text((1230, 18), title_loc, font=font(VAZB, 32), fill=(40, 40, 70), anchor='ra', direction='rtl', language=lang)
    d.text((260, 62), 'SYNTHETIC TEST SPECIMEN - NOT A REAL DOCUMENT', font=font(SANSB, 18), fill=(190, 40, 40))
    d.rectangle([40, 120, 250, 400], fill=(205, 205, 200), outline=(120, 120, 120)); d.text((95, 250), 'PHOTO', font=font(SANS, 26), fill=(120, 120, 120))
    birth = p['birth'].split('-'); exp = p['expiry'].split('-')
    fmt = (lambda y, m, dd: dd + ' ' + MON[int(m) - 1] + ' ' + y) if p['datefmt'] == 'mon' else (lambda y, m, dd: dd + '/' + m + '/' + y)
    rows = [('Surname', p['surname']), ('Given Names', p['given'] or '-'), ('Nationality', NAT_T.get(p['nat'], p['nat'])), ('Date of Birth', fmt(*birth)),
            ('Sex', p['sex']), ('Date of Expiry', fmt(*exp)), ('Passport No.', p['number'])]
    loc = LABELS.get(lang); lf, vf = font(SANS, 15), font(SANSB, 24)
    y = 110
    for i, (lab, v) in enumerate(rows):
        x = 280 if i < 4 else 760; yy = y + (i if i < 4 else i - 4) * 70
        d.text((x, yy), lab, font=lf, fill=(80, 80, 100))
        if loc: d.text((x + 200, yy - 2), loc[min(i, 6)], font=font(VAZ, 17), fill=(80, 80, 100), direction='rtl', language=lang)
        d.text((x, yy + 20), v, font=vf, fill=(20, 20, 30))
    if p.get('local_name') and lang: d.text((1230, 410), p['local_name'], font=font(VAZB, 30), fill=(20, 20, 30), anchor='ra', direction='rtl', language=lang)
    # MRZ: OCR-B, 2.54 mm pitch = 25.4 px at 10 px/mm; size chosen so the advance width matches
    l1, l2 = mrz(p); f = font(OCRB, 10); adv = f.getlength('<'); size = 10 * 25.4 / adv; f = font(OCRB, int(round(size)))
    pitch = 25.4; x0 = (W - 44 * pitch) / 2
    for li, (line, base) in enumerate([(l1, 742), (l2, 812)]):
        for i, ch in enumerate(line): d.text((x0 + i * pitch, base), ch, font=f, fill=(15, 15, 20), anchor='ls')
    return im, (l1, l2)

def table(w, h, r):
    base = np.array(r.choice([(120, 92, 70), (150, 130, 110), (60, 60, 64), (200, 196, 188), (90, 110, 130)]), np.float32)
    noise = cv2.GaussianBlur(np.random.default_rng(r.randint(0, 1 << 30)).normal(0, 1, (h // 8, w // 8)).astype(np.float32), (0, 0), 3)
    noise = cv2.resize(noise, (w, h)); grain = np.sin(np.linspace(0, r.uniform(30, 90), w))[None, :] * r.uniform(0, 10)
    return np.clip(base[None, None, :] + (noise * 18 + grain)[:, :, None], 0, 255).astype(np.uint8)

def photo(pg, r, cond):
    portrait = cond.get('portrait', r.random() < 0.35); W, H = (3024, 4032) if portrait else (4032, 3024)
    if cond.get('small'): W, H = W // 2, H // 2
    bg = table(W, H, r); src = np.array(pg)[:, :, ::-1].copy(); ph, pw = src.shape[:2]
    frac = cond.get('fill', r.uniform(0.45, 0.85)); tw = min(W, H * 1.4) * frac; s = tw / pw
    ang = math.radians(cond.get('angle', r.uniform(-12, 12)) + (90 if portrait and cond.get('rot_page', False) else 0) + cond.get('flip', 0))
    cx, cy = W / 2 + r.uniform(-0.12, 0.12) * W, H / 2 + r.uniform(-0.12, 0.12) * H
    corners = np.array([[-pw / 2, -ph / 2], [pw / 2, -ph / 2], [pw / 2, ph / 2], [-pw / 2, ph / 2]], np.float32) * s
    persp = cond.get('persp', r.uniform(0, 0.10))
    corners = corners + np.array([[r.uniform(-1, 1), r.uniform(-1, 1)] for _ in range(4)], np.float32) * persp * tw
    if cond.get('keystone'): corners[0, 0] += 0.08 * tw; corners[1, 0] -= 0.08 * tw   # top edge shorter (phone tilted back)
    rot = np.array([[math.cos(ang), -math.sin(ang)], [math.sin(ang), math.cos(ang)]], np.float32)
    dst = (corners @ rot.T) + np.array([cx, cy], np.float32)
    M = cv2.getPerspectiveTransform(np.array([[0, 0], [pw, 0], [pw, ph], [0, ph]], np.float32), dst.astype(np.float32))
    warped = cv2.warpPerspective(src, M, (W, H), flags=cv2.INTER_CUBIC); mask = cv2.warpPerspective(np.full((ph, pw), 255, np.uint8), M, (W, H))
    soft = cv2.GaussianBlur(mask, (0, 0), 1.2)[:, :, None] / 255.0
    sh = cv2.GaussianBlur(mask, (0, 0), 25)[:, :, None] / 255.0; bgf = bg.astype(np.float32) * (1 - 0.35 * np.roll(sh, (18, 18), (0, 1)))
    img = bgf * (1 - soft) + warped.astype(np.float32) * soft
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    light = 1 + cond.get('gradient', r.uniform(0, 0.35)) * ((xx / W - 0.5) * r.choice([-1, 1]) + (yy / H - 0.5) * r.choice([-1, 1]))
    img *= light[:, :, None]
    if cond.get('shadow'):   # hard shadow of a hand / phone over part of the page
        poly = np.array([[r.uniform(0, W), 0], [r.uniform(0, W), 0], [r.uniform(0, W), H], [r.uniform(0, W), H]], np.int32); sm = np.zeros((H, W), np.uint8)
        cv2.fillPoly(sm, [poly], 255); sm = cv2.GaussianBlur(sm, (0, 0), 30)[:, :, None] / 255.0; img *= 1 - cond['shadow'] * sm
    if cond.get('glare'):
        gx, gy = cx + r.uniform(-0.3, 0.3) * tw, cy + r.uniform(-0.2, 0.2) * tw; rad = cond['glare'] * tw
        gm = np.exp(-(((xx - gx) / rad) ** 2 + ((yy - gy) / (rad * 0.6)) ** 2))[:, :, None]; img = img + gm * 170
    if cond.get('dark'): img = 255 * (np.clip(img, 0, 255) / 255) ** 1.6 * cond['dark']
    img = np.clip(img, 0, 255).astype(np.uint8)
    if cond.get('blur'): img = cv2.GaussianBlur(img, (0, 0), cond['blur'])
    if cond.get('motion'): k = np.zeros((int(cond['motion']), int(cond['motion'])), np.float32); k[k.shape[0] // 2, :] = 1 / k.shape[0]; img = cv2.filter2D(img, -1, k)
    nz = cond.get('noise', r.uniform(2, 6)); img = np.clip(img.astype(np.float32) + np.random.default_rng(r.randint(0, 1 << 30)).normal(0, nz, img.shape), 0, 255).astype(np.uint8)
    return Image.fromarray(img[:, :, ::-1])

CONDS = [  # name, condition, how many of the COUNT cases
  ('clean', {'angle': 0, 'persp': 0.01, 'gradient': 0.05}, 1), ('tilt', {}, 3), ('tilt15', {'angle': 15}, 1), ('keystone', {'keystone': True, 'persp': 0.04}, 2),
  ('small-in-frame', {'fill': 0.42}, 1), ('shadow', {'shadow': 0.45}, 2), ('low-light', {'dark': 0.55, 'noise': 9}, 2), ('glare-edge', {'glare': 0.12}, 1),
  ('soft-focus', {'blur': 2.2}, 1), ('motion', {'motion': 9}, 1), ('upside-down', {'flip': 180}, 1), ('portrait-page-90', {'portrait': True, 'rot_page': True}, 1),
  ('half-res', {'small': True}, 1)]

def main():
    out = sys.argv[1]; count = int(sys.argv[2]) if len(sys.argv) > 2 else 72; seed = int(sys.argv[3]) if len(sys.argv) > 3 else 7202; os.makedirs(out, exist_ok=True)
    r = random.Random(seed); np.random.seed(seed); wsum = sum(c[2] for c in CONDS); plan = []
    for name, c, w in CONDS: plan += [(name, c)] * max(1, round(count * w / wsum))
    plan = plan[:count]; man = []
    layouts = ['IRQ', 'IRQ', 'IRQ', 'IRQ_OLD', 'IRN', 'IRN', 'IRN_OLD', 'TUR', 'D', 'GBR']
    for i, (cname, cond) in enumerate(plan):
        lay = layouts[i % len(layouts)]; issuer = lay.split('_')[0]
        nat = issuer if r.random() > 0.15 else r.choice(['IRQ', 'IRN', 'XXA', 'TUR']) if issuer in ('TUR', 'GBR', 'D') else issuer
        sur, giv = r.choice(SURN), r.choice(GIVEN)
        if i % 17 == 5: giv = ''            # a passport with no given name
        y = r.randint(1950, 2019); b = '%04d-%02d-%02d' % (y, r.randint(1, 12), r.randint(1, 28)); e = '%04d-%02d-%02d' % (r.randint(2027, 2035), r.randint(1, 12), r.randint(1, 28))
        p = {'layout': lay, 'issuer': issuer, 'nat': nat, 'surname': sur, 'given': giv, 'number': LAYOUT[lay][3](r), 'birth': b, 'expiry': e, 'sex': r.choice('MF'), 'datefmt': r.choice(['mon', 'num']),
             'local_name': {'ar': 'اسم تجريبي', 'fa': 'نام آزمایشی'}.get(LAYOUT[lay][2])}
        pg, (l1, l2) = page(p, r); img = photo(pg, r, dict(cond)); fn = '%02d-%s-%s.jpg' % (i, lay.lower(), cname)
        img.save(os.path.join(out, fn), quality=r.randint(78, 92))
        trunc = len((sur + '<<' + giv).replace(' ', '<')) > 39
        man.append({'file': fn, 'condition': cname, 'layout': lay, 'mrz': [l1, l2], 'truncated': trunc, 'fields': {
            'lastName': sur, 'firstName': giv, 'documentNumber': p['number'], 'nationalityCode': nat, 'issuerCode': issuer, 'birthDate': b, 'documentExpiry': e, 'gender': 'MALE' if p['sex'] == 'M' else 'FEMALE'}})
    json.dump(man, open(os.path.join(out, 'photos.json'), 'w'), indent=1, ensure_ascii=False); print(len(man), 'photos in', out)

if __name__ == '__main__': main()
