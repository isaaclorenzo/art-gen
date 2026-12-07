// Método DESIGN TOP llevado a instrucciones para el modelo de razonamiento.
// Cada función devuelve los mensajes de una etapa; todas piden JSON estricto.

export const PIECES = {
  poster:    { label: 'Póster',              aspect: '3:4',  brief: 'póster impreso o digital' },
  post:      { label: 'Post para redes',     aspect: '1:1',  brief: 'publicación cuadrada para redes sociales' },
  story:     { label: 'Historia vertical',   aspect: '9:16', brief: 'historia o reel vertical' },
  logo:      { label: 'Logotipo',            aspect: '1:1',  brief: 'logotipo o símbolo de marca sobre fondo liso' },
  packaging: { label: 'Packaging',           aspect: '4:3',  brief: 'envase o empaque de producto fotografiado' },
  banner:    { label: 'Banner web',          aspect: '16:9', brief: 'banner horizontal para web' },
  keyvisual: { label: 'Key visual',          aspect: '16:9', brief: 'imagen principal de campaña' },
  mockups:   { label: 'Mundo de marca',      aspect: '4:3',  brief: 'aplicaciones de marca en objetos reales (tazas, bolsas, señalética, papelería)' },
};

// Looks que cualquier modelo produce sin mirar el brief (DESIGN TOP · art-direction §2).
export const GROOVE_LOOKS = [
  'SaaS violeta: degradado índigo-violeta, héroe centrado, tres tarjetas con icono',
  'Crema artesanal: fondo crema, serif de alto contraste en cursiva, acento terracota',
  'Neón oscuro: casi negro, un acento neón, bordes que brillan, rejilla de fondo',
  'Editorial de periódico: filetes finos, serif en cursiva, versales con mucho tracking',
  'Neobrutalista: colores planos saturados, cajas negras, sombras duras',
  'Cristal: paneles translúcidos con desenfoque sobre manchas de color',
  'Bento genérico: rejilla de tarjetas redondeadas idénticas',
];

// Señales de imagen generada genérica: van como restricciones negativas en cada prompt.
export const IMAGE_SLOP = [
  'no purple-blue gradients', 'no glowing neon edges', 'no floating 3D blobs or orbs',
  'no glassmorphism panels', 'no generic stock smiles', 'no lens flares',
  'no over-smoothed plastic skin', 'no random gibberish text', 'no watermark',
  'no centered symmetric template layout unless the route asks for it',
];

const SYSTEM = `Eres el director de arte de Art Gen. Trabajas con el método DESIGN TOP:
- La dirección sale del SUJETO (oficio, objetos, documentos, lugares, rituales de la marca), nunca de la categoría.
- Nada de adjetivos vacíos («moderno», «limpio», «premium», «elegante») como idea: nombra cosas concretas.
- Verdad: no inventes datos de la marca. Si algo es suposición, márcalo como «supuesto».
- No copies logos, fotos ni textos de terceros.
- Responde SIEMPRE con un único objeto JSON válido, sin texto fuera del JSON, en español.`;

const sys = (extra = '') => ({ role: 'system', content: SYSTEM + (extra ? `\n${extra}` : '') });

// Separa los datos (que no se deben repetir) del formato de respuesta.
function ask(task, data, format, rules = []) {
  return {
    role: 'user',
    content: [
      `TAREA: ${task}`,
      '',
      'DATOS (no los repitas en la respuesta):',
      JSON.stringify(data, null, 1),
      rules.length ? `\nREGLAS:\n- ${rules.join('\n- ')}` : '',
      '',
      'RESPUESTA: devuelve SOLO un objeto JSON con exactamente estas claves en el nivel superior, sustituyendo cada descripción por tu contenido:',
      JSON.stringify(format, null, 1),
    ].join('\n'),
  };
}

export function briefLine(brief) {
  const p = PIECES[brief.piece] || PIECES.poster;
  return `${p.label} (${p.brief}) para «${brief.brand}»` +
    (brief.goal ? `. Objetivo: ${brief.goal}` : '') +
    (brief.audience ? `. Público: ${brief.audience}` : '') +
    (brief.notes ? `. Notas: ${brief.notes}` : '');
}

// 1 · Si no hay web, proponer dominios candidatos (el motor comprueba cuál responde).
export function siteCandidates(brief) {
  return [
    sys('Propón dominios web oficiales probables.'),
    ask('Dame hasta 3 URLs candidatas de la web oficial de esta marca, la más probable primero. Si es una marca inventada o local sin web, devuelve la lista vacía.',
      { marca: brief.brand, contexto: [brief.goal, brief.notes].filter(Boolean).join('. ') },
      { candidatas: ['https://dominio-probable.com'] }),
  ];
}


// Los proveedores abiertos cortan las respuestas largas (~1 800 caracteres):
// cada etapa se parte en llamadas de salida corta.

function evidenceOf(research) {
  const site = research.site || {};
  return {
    web: site.url || null, titulo: site.title || '', descripcion: site.description || '',
    titulares: (site.headings || []).slice(0, 6),
    colores_medidos: (site.colors || []).slice(0, 10).map((c) => c.hex + (c.neutral ? ' (neutro)' : '')),
    tipografias_declaradas: (site.fonts || []).map((f) => f.family),
    enciclopedia: research.wiki ? `${research.wiki.title}: ${clip(research.wiki.extract, 700)}` : null,
  };
}
const clip = (s, n) => (s && s.length > n ? s.slice(0, n) + '…' : s || '');

// 2a · Ficha de marca: identidad.
export function brandCore(brief, research) {
  return [
    sys('Etapa ESTUDIAR · ficha de marca. Usa solo la evidencia; lo demás va en «supuestos». Frases cortas.'),
    ask('Escribe la ficha de identidad de la marca para el encargo.', { encargo: briefLine(brief), evidencia: evidenceOf(research) }, {
      resumen: 'qué es la marca, 1-2 frases',
      mecanismo: 'qué hace que su alternativa no hace, sin adjetivos, 1 frase',
      escena: 'quién la usa, dónde, con qué luz y ánimo, 1 frase',
      personalidad: ['3 rasgos observables, 2-4 palabras cada uno'],
      sujeto: ['8 objetos, documentos, lugares o rituales concretos del mundo de la marca, 2-5 palabras cada uno'],
      categoria: 'categoría de producto en 3-5 palabras',
      supuestos: ['hasta 3 cosas que asumiste sin evidencia'],
    }, ['Si la enciclopedia habla de otra cosa con el mismo nombre (un lugar, una persona), ignórala.']),
  ];
}

// 2b · Ficha de marca: lenguaje visual y búsquedas.
export function brandVisual(brief, research, core) {
  return [
    sys('Etapa ESTUDIAR · lenguaje visual de la marca. Respuestas breves.'),
    ask('Interpreta los colores y tipografías medidos y propone búsquedas de referencias.', {
      encargo: briefLine(brief), categoria: core.categoria, sujeto: core.sujeto,
      colores_medidos: evidenceOf(research).colores_medidos, tipografias_declaradas: evidenceOf(research).tipografias_declaradas,
    }, {
      colores: [{ hex: '#RRGGBB tomado de colores_medidos', papel: 'principal|acento|fondo|tinta' }],
      tipografia: 'qué dicen sus fuentes sobre la voz, 1 frase, o «sin evidencia»',
      busquedas_categoria: ['3 búsquedas cortas en INGLÉS de referencias de diseño de esta categoría y pieza'],
      busqueda_archivo: 'una búsqueda corta en INGLÉS para archivo histórico de carteles o tipografía ligada al sujeto',
    }, ['Máximo 5 colores, solo hex que estén en colores_medidos.']),
  ];
}

// 3 · Tipografía: elige parejas del catálogo DESIGN TOP.
export function typePairs(brief, sheet, catalog, brandFonts) {
  const list = catalog.filter((f) => !f.spent).map((f) => `${f.family} [${f.character}; ${f.roles.join('/')}]`).join('\n');
  return [
    sys('Etapa ESTUDIAR · referencias tipográficas. Elige SOLO familias de la lista dada, escritas exactamente igual.'),
    { role: 'user', content: `Encargo: ${briefLine(brief)}
Personalidad: ${(sheet.personalidad || []).join(', ')}
Sujeto: ${(sheet.sujeto || []).join(', ')}
Tipografías reales de la marca: ${brandFonts.length ? brandFonts.join(', ') : 'sin evidencia'}

Catálogo permitido (familia [carácter; roles]):
${list}

TAREA: propón 3 parejas MUY distintas entre sí (display + texto), cada una derivada de un objeto o documento del sujeto, nunca de la categoría. Evita Inter y fuentes del sistema.
RESPUESTA: devuelve SOLO este objeto JSON, con frases de menos de 15 palabras: {"parejas":[{"display":"Familia exacta","texto":"Familia exacta","de_donde_sale":"objeto o documento del sujeto","voz":"cómo suena"}]}` },
  ];
}

// 4a · Dirección: surco y cinco mundos.
export function worlds(brief, sheet, pair, pins) {
  return [
    sys('Etapa DIRIGIR · método art-direction de DESIGN TOP: nombra el surco y deriva cinco mundos del sujeto. Respuestas breves.'),
    ask('Nombra el surco de la categoría y deriva 5 mundos visuales del sujeto de la marca.', {
      encargo: briefLine(brief), mecanismo: sheet.mecanismo, escena: sheet.escena, sujeto: sheet.sujeto,
      tipografia_elegida: pair ? `${pair.display} + ${pair.texto}` : 'libre',
      referencias_fijadas: pins.map((p) => p.title).slice(0, 6),
      looks_gastados_prohibidos: GROOVE_LOOKS,
    }, {
      surco: { pieza_tipica: 'lo que esta categoría siempre entrega, 1 frase', opuesto_previsible: '1 frase' },
      mundos: [{ mundo: 'nombre concreto, 2-5 palabras', tipo: 'objeto|documento|lugar|ritual|tradición gráfica', por_que: 'por qué resuena, 1 frase', viable: true }],
    }, [
      'Un mundo es un objeto, documento, lugar, ritual o tradición gráfica del sujeto. Nunca un adjetivo ni otra web.',
      'Exactamente 5 mundos, cada uno de un tipo distinto.',
      'viable:false si cae en el surco, en un look gastado o no aguanta la pieza.',
    ]),
  ];
}

// 4b · Dirección: una ruta completa para un mundo.
export function routeFor(brief, sheet, pair, world, others) {
  return [
    sys('Etapa DIRIGIR · escribe la ruta como contrato comprobable. Frases cortas y concretas.'),
    ask(`Escribe la ruta de diseño del mundo «${world.mundo}» para la pieza.`, {
      encargo: briefLine(brief), mundo: world, mecanismo: sheet.mecanismo,
      colores_marca: (sheet.colores || []).map((c) => `${c.hex} ${c.papel || ''}`.trim()),
      tipografia: pair ? `${pair.display} + ${pair.texto}` : 'libre',
      otros_mundos: others,
    }, {
      tesis: 'la idea que posee la pieza y lo que rechaza, 1 frase',
      como_se_ve: 'fondo, tinta, letra, forma repetida, 1 frase',
      firma: 'el elemento que ninguna otra marca tendría, 1 frase',
      rechaza: ['3 cosas concretas, 2-6 palabras'],
      paleta: [{ hex: '#RRGGBB', papel: 'fondo|tinta|acento|apoyo' }],
      titular: 'texto de la pieza, máximo 8 palabras, o vacío',
      composicion: 'qué hay, dónde y a qué escala, 1 frase',
      sustitucion: 'si pones otra marca, ¿deja de tener sentido? sí/no y por qué, 1 frase',
      memoria: 'qué se recuerda una hora después, 1 frase',
    }, [
      'Paleta de 3 o 4 colores, no todos los de la marca: elige 1 o 2 de la marca y añade 1 o 2 sacados de los materiales del mundo (tela, papel, metal, luz).',
      'El fondo de la paleta sale del mundo, no es blanco ni negro puros salvo que el mundo lo pida.',
      'Titular sin verbos vacíos (potencia, revoluciona, eleva).',
      'Debe distinguirse claramente de los otros mundos.',
    ]),
  ];
}

// 5a · Producción: composiciones distintas dentro de la ruta.
export function compositions(brief, route, note, n = 4) {
  const p = PIECES[brief.piece] || PIECES.poster;
  return [
    sys('Etapa PRODUCIR · planifica composiciones distintas dentro de una misma ruta. Respuestas breves.'),
    ask(`Propón ${n} composiciones distintas para la pieza.`, {
      pieza: `${p.label}: ${p.brief}`, proporcion: brief.aspect || p.aspect,
      ruta: { mundo: route.mundo, tesis: route.tesis, como_se_ve: route.como_se_ve, firma: route.firma, composicion: route.composicion },
      nota_del_usuario: note || null,
    }, { composiciones: [{ titulo: '2-4 palabras', encuadre: 'qué se ve, punto de vista y escala, 1 frase' }] },
    [`Exactamente ${n}, que cambien encuadre, escala o punto de vista.`, 'Si hay nota del usuario, manda sobre todo lo demás.']),
  ];
}

// 5b · Producción: el prompt de imagen de una composición.
export function imagePrompt(brief, sheet, route, pair, comp, note) {
  const p = PIECES[brief.piece] || PIECES.poster;
  return [
    sys('Etapa PRODUCIR · escribe UN prompt de imagen en INGLÉS para un modelo de imagen de alta calidad (Google Flow / Nano Banana). Concreto y visual.'),
    ask('Escribe el prompt de imagen de esta composición.', {
      pieza: `${p.label}: ${p.brief}`, proporcion: brief.aspect || p.aspect, marca: brief.brand,
      composicion: comp,
      ruta: { mundo: route.mundo, como_se_ve: route.como_se_ve, firma: route.firma, paleta: route.paleta, titular: route.titular, rechaza: route.rechaza },
      tipografia: pair ? `${pair.display} (display), ${pair.texto} (text)` : null,
      nota_del_usuario: note || null,
    }, { prompt: 'english image prompt, 60-110 words' }, [
      'Incluye: sujeto y acción, encuadre, materiales y luz, paleta con hex, tipografía descrita (peso, ancho, estilo) y el texto exacto entre comillas si la pieza lleva texto.',
      'Nombre de la marca escrito correctamente si aparece.',
      'No incluyas negativos: se añaden después.',
    ]),
  ];
}

export const withNegatives = (prompt) => `${prompt.trim().replace(/[.\s]+$/, '')}. Avoid: ${IMAGE_SLOP.map((s) => s.replace(/^no /, '')).join(', ')}.`;

// 6 · Revisión: reescribe un prompt según la nota del usuario y la medición.
export function revisePrompt(prompt, note, measure) {
  return [
    sys('Etapa VERIFICAR · corrige un prompt de imagen en INGLÉS según la nota del director y la medición.'),
    ask('Reescribe el prompt aplicando la nota. Conserva lo que no contradiga la nota.', {
      prompt_actual: prompt.split(' Avoid:')[0],
      nota: note || 'acercar a la paleta de la ruta',
      medicion: measure || null,
    }, { prompt: 'english image prompt corregido, 60-110 words', cambios: ['qué cambiaste, en español, breve'] }),
  ];
}

// Sorteo entre rutas viables (DESIGN TOP: no elegir por gusto).
export function roll(n) {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
}
