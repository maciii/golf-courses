/**
 * Zkrátí zápis HTML beze změny výsledku: prohlížeč z něj postaví stejný strom.
 * Vynechá uvozovky a koncové značky, které HTML dovoluje vynechat.
 * Web má desítky tisíc stránek a hosting dovolí 1 GB, takže každý bajt je tu padesátkrát.
 */
const UVOZOVKY = /="([^"\s'=<>`]+)"(?!\/>)/g
const KONCE = [
  [/<\/(?:td|th)>(?=<(?:td|th)[ >]|<\/tr>)/g, ''],
  [/<\/tr>(?=<tr[ >]|<\/t(?:body|head)>)/g, ''],
  [/<\/tbody>(?=<\/table>)/g, ''],
  [/<\/thead>(?=<tbody>)/g, ''],
  [/<\/li>(?=<li[ >]|<\/ul>)/g, ''],
  [/<\/dt>(?=<dd[ >])/g, ''],
  [/<\/dd>(?=<\/(?:div|dl)>)/g, ''],
]

export const zhusti = (html) =>
  html.split(/(<script\b[^>]*>[\s\S]*?<\/script>)/).map((part) => {
    if (part.startsWith('<script')) return part
    // Uvozovky jen uvnitř značek. Před `/>` zůstanou, lomítko by se připojilo k hodnotě.
    let out = part.replace(/<[a-z][^>]*>/g, (tag) => tag.replace(UVOZOVKY, '=$1'))
    for (const [end, by] of KONCE) out = out.replace(end, by)
    return out
  }).join('')
