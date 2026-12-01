const idPattern=/^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const resource=/^(item|item_tag)\(([a-z0-9_.-]+:[a-z0-9_./-]+)\)/;
export function taskOptions(task){
  if(task.type!=='item')return [];
  if(!task.filter)return idPattern.test(task.itemId)&&!task.itemId.startsWith('ftbfiltersystem:')?
    [{id:task.itemId,kind:'item'}]:[];
  let input=task.filter.replace(/ftbfiltersystem:(?=item(?:_tag)?\(|or\()/g,'').replace(/\s/g,'');
  const alternatives=input.startsWith('or(')&&input.endsWith(')');
  if(alternatives)input=input.slice(3,-1);
  const values=[];
  while(input){
    const match=resource.exec(input);
    if(!match)return [];
    values.push({id:match[2],kind:match[1]==='item'?'item':'tag'});
    input=input.slice(match[0].length).replace(/^,/, '');
    if(input&&!alternatives)return [];
  }
  return values;
}

export function requirementBatch(quests,profile,state,choices=new Map()){
  const items=new Map(),unresolved=[];
  for(const quest of quests){
    if(state.get(quest.id)?.complete)continue;
    const required=quest.tasks.filter(task=>!task.optional_task);
    if(!required.length&&quest.tasks.length){
      unresolved.push({quest:quest.id,reason:'Выполни любое из альтернативных требований.'});
    }
    for(const task of required){
      const count=Math.max(0,task.required-(profile.tasks[quest.id]?.[task.id]||0));
      if(!count)continue;
      if(task.type!=='item'){
        unresolved.push({quest:quest.id,task:task.id,reason:'Нужна проверка действия в игре.'});
        continue;
      }
      const options=taskOptions(task);
      const selected=choices.get(task.id);
      const resource=selected?.kind==='item'&&options.some(option=>option.kind==='tag')?selected:
        options.find(option=>option.id===selected?.id)||(options.length===1?options[0]:null);
      if(!resource||resource.kind!=='item'||task.match_nbt||task.weak_nbt_match){
        unresolved.push({quest:quest.id,task:task.id,reason:resource?.kind==='tag'?
          'Нужно выбрать конкретный предмет из группы.':'Нужно уточнить вариант предмета или его данные.'});
        continue;
      }
      const row=items.get(resource.id)||{id:resource.id,consumed:0,carried:0};
      if(task.consume_items)row.consumed+=count;
      else row.carried=Math.max(row.carried,count);
      items.set(resource.id,row);
    }
  }
  return {items:[...items.values()].map(({id,consumed,carried})=>({id,count:consumed+carried})),unresolved};
}

export const notes={
  '78E3BF0BEB48635B':{instructions:'Подбери свободный камень из группы раскалываемых пород или кремень. Открой интерфейс раскалывания с камнем в руке и проверь нужный шаблон в рецептах. Руда и случайный щебень не заменяют раскалываемый камень.',
    source:'Рецепт квеста и Field Guide, Sticks and Stones',tools:[['geo','Гранит и другие породы',{query:'granite'}]]},
  '5301A38F7EA81140':{technology:'Костёр даёт ранний способ нагрева и приготовления пищи.',instructions:'Сначала изготовь поджигатель. Собери костёр из брёвен, палок и растопки и зажги его поджигателем. Для отметки наблюдения подойди к готовому костру и посмотри на него. Один поджигатель закрывает только требование предмета.',
    source:'Квест «Костёр», типы item и observation; TerraFirmaCraft Field Guide'},
  '3630ED3B85753BB2':{technology:'Обжиг форм и сосудов в земляной печи.',instructions:'Поставь необожжённую заготовку в яму, добавь солому и брёвна, затем подожги. Учитывай время обжига. Для задания с наблюдением проверь горящую печь по условию из карточки.',
    source:'Квест «Земляная печь» и TerraFirmaCraft Field Guide, Pit Kilns'},
  '6EEBBF78AFA3F42A':{technology:'Переход к медной наковальне.',instructions:'Подготовь керамическую форму слитка и подбери источник меди. В каталоге открой именно способы получения медного слитка. Если выбираешь нагрев руды, проверь объём расплава на входных предметах.',
    source:'TFG 0.13.18, экспорт крафтов и квест «Медь для наковальни»',tools:[['geo','Медные руды',{query:'copper'}]]},
  '3C48CA0DAB4EE71B':{technology:'Ковка на медной наковальне.',instructions:'Открой рецепт медной наковальни и проверь требуемый тип слитка. Для следующей ковки укажи сид мира или цель с игровой шкалы. Сварка заготовки и ковка в наковальне считаются разными операциями.',
    source:'TFG 0.13.18, рецепты наковальни и сварки',tools:[['forge','Открыть кузницу',{}]]},
  '3C173357029AB649':{technology:'Ковка на наковальне уровня 2.',instructions:'Квест принимает группу бронзовых наковален. Сначала выбери конкретный допустимый сплав и проверь его литейные пропорции. Обычная бронза — один из вариантов.',
    source:'FTB Quests, тег tfc:bronze_anvils; оптимизатор сплавов 0.13.18',tools:[['alloys','Подобрать обычную бронзу',{id:'tfc:alloy/bronze'}]]},
  '0D0D461AE3A3F7BF':{technology:'Коксование и побочные продукты коксовой печи.',instructions:'Проверь схему коксовой печи и ведомость блоков отдельно. Предметные проверки квеста требуют контроллер, кирпичи и люк. Это условия квеста, а полный набор для рабочей конструкции показывает схема.',
    source:'Три item-требования квеста; схема GregTech в атласе Kuznica',tools:[['multi','Схема коксовой печи',{id:'coke_oven'}]]},
  '1059288C22CB56BB':{technology:'Механическое вращение через скотный привод.',instructions:'В сводке металлов выбери рецепт привода под имеющуюся бронзу. После крафта подсоедини передачу к приводу в игре. Молоток и пила в верстаке учитываются как инструменты.',
    source:'tfg:shaped/horse_crank_bronze и варианты рецепта'},
  '0D1E3CAF5D4B6B7B':{instructions:'У квеста необычно большое количество хлеба. Сначала открой рецептуру блюда и сравни несколько доступных способов. Для нужного количества используй сводку крафта.',
    source:'Требование квеста и база кулинарии 0.13.18',tools:[['cooking','Рецепты чесночного хлеба',{id:'firmalife:food/garlic_bread'}]]}
};
