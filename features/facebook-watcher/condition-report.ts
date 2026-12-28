// Evidence from the seller's words only. No inference from decor or room labels.
const states = [
  ["Generalny remont", /(?:do|wymaga|potrzebuje) (?:generalnego|kapitalnego|gruntownego|kompleksowego|calkowitego) remontu|do remontu (?:generalnego|kapitalnego)|do generalki/],
  ["Do remontu", /do (?:czesciowego )?remontu|wymaga (?:czesciowego )?remontu|stan do remontu/],
  ["Do odświeżenia", /do (?:lekkiego )?odswiezenia|wymaga (?:jedynie |tylko )?odswiezenia|do odmalowania/],
  ["Po remoncie", /po (?:(?:swiezo przeprowadzonym|generalnym|kapitalnym|kompleksowym|gruntownym) )?remoncie|swiezo wyremontowan/],
] as const;
const checks = [
  [/instalacj.{0,45}do wymiany|do wymiany.{0,45}instalacj|aluminiow.{0,15}instalacj|instalacj.{0,25}aluminiow/, "Sprawdź zakres wymiany instalacji"],
  [/wilgoc|zawilgoc|zagrzyb|plesn/, "Sprawdź wilgoć i wentylację"],
  [/bez (?:kw\b|ksiegi wieczystej)|brak (?:kw\b|ksiegi wieczystej)/, "Zweryfikuj tytuł prawny i możliwość założenia KW"],
  [/z lokator|dozywoci|sluzebnos|udzial w nieruchomosci/, "Sprawdź prawa osób trzecich i zakres sprzedaży"],
] as const;

export function assessCondition(description:string,ocr=""){
  const hits=new Map<number,{quote:string;source:string}>();
  const risks=new Set<string>();
  for(const [source,text] of [["Opis",description],["OCR",ocr]]){
    for(const sentence of text.slice(0,20000).split(/[.!?;•|]+/u)){
      const quote=sentence.replace(/\s+/gu," ").trim();
      const clause=quote.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replaceAll("ł","l");
      if(!clause)continue;
      for(const [rule,label] of checks)if(rule.test(clause)&&!/(bez|brak|nie ma) (wilgoci|plesni|zawilgocenia|sluzebnosci)/.test(clause))risks.add(label);
      for(const [index,[,rule]] of states.entries()){
        const match=rule.exec(clause);
        if(!match)continue;
        if(index<3&&/(?:lazienka|kuchnia|pokoj|balkon) (?:jest |sa )?(?:do remontu|wymaga remontu|do odswiezenia)/.test(clause))risks.add("Sprawdź zakres prac w poszczególnych pomieszczeniach");
        const before=clause.slice(0,match.index);
        if(/\b(?:nie|bez|brak|koszt|ekipa|firma|szukam|kupie)\b[^,]{0,40}$/.test(before))continue;
        if(/(?:blok|budynek|dach|klatka|elewacja|winda|lazienka|kuchnia|pokoj|balkon|kamienica|instalacja)\b[^,]{0,32}$/.test(before))continue;
        if(/^(?: (?:dachu|elewacji|klatki|budynku|lazienki|kuchni|balkonu|okien|windy))\b/.test(clause.slice(match.index+match[0].length)))continue;
        if(!hits.has(index))hits.set(index,{source,quote:quote.slice(Math.max(0,match.index-45),match.index+match[0].length+50)});
      }
    }
  }
  if(hits.has(0))hits.delete(1);
  const conflict=hits.size>1;
  const index=hits.size===1?[...hits.keys()][0]:-1;
  return {label:conflict?"Sprzeczne informacje":states[index]?.[0]??"Nieustalony",index,
    evidence:[...hits.values()],risks:[...risks],conflict};
}
