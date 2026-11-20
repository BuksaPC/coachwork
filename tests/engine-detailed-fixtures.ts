/** Partial known specifications, not fitted peak-output targets. Only inlet valve head diameter
 * is entered, to isolate one measured geometry input while all other optional inputs remain Auto.
 * Manufacturer-authored references (some hosted mirrors) are repeated in docs/engine.md.
 */
export const MEASURED_INLET_VALVES = [
  { prefix: 'GM LS7', mm: 56, source: 'https://www.pff.de/wcf/file-download/709393/', note: 'Dale A. Gerard, GM Powertrain, Advanced Materials & Processes Jan 2008, p. 33.' },
  { prefix: 'Toyota 3S-GTE', mm: 33.5, source: 'https://www.supertechperformance.com/dl-400298/2026-Catalog_WEB-sprd.pdf', note: '3SGTE TIVN-1011: 34 mm (+0.5), so standard diameter is inferred as 33.5 mm.' },
  { prefix: 'Nissan SR20DET', mm: 34.15, source: 'https://www.epartrade.com/uploads/contents/7e0a71a6-6415-11e8-be4b-560001755c9c/2022/11/6362e546ecdfd_supertech23.pdf', note: 'Supertech SR20 standard inlet NIVN-1005.' },
  { prefix: 'Nissan RB26', mm: 34.65, source: 'https://www.epartrade.com/uploads/contents/7e0a71a6-6415-11e8-be4b-560001755c9c/2022/11/6362e546ecdfd_supertech23.pdf', note: 'Supertech RB26 standard inlet NIVN-1030.' },
  { prefix: 'Nissan VQ35DE', mm: 37.15, source: 'https://rs-e.co.jp/catalogue/20170310_RSE_cata_ss.pdf', note: 'RSE RA303D-NS04A: 38.15 (+1.0 relative to genuine); standard inferred as 37.15 mm.' },
  { prefix: 'Ducati 1098', mm: 42, source: 'https://eucurtomoto.com.br/download_arquivos/Downloads/Ducati/1098/Manual%20de%20Servico%201098%202007.pdf', note: 'Ducati 1098/1098S MY2007 workshop manual, C1.1 technical data.' }
];
