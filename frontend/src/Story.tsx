import { useLayoutEffect, useRef, useState } from 'react';
import { scrollToChapter, startStoryMotion } from './storyMotion';

const base = import.meta.env.BASE_URL;
const demoMode = import.meta.env.MODE === 'pages';
const destination = demoMode ? '?demo' : '#planner';
const titles = ['Начало', 'Цели и бюджет', 'Продуктовая корзина', 'Твой рацион'];

export function Arrow({ down = false }: { down?: boolean }) {
  return <span aria-hidden="true" className={`arrow ${down ? 'arrow-down' : ''}`}>↗</span>;
}
export function Brand() {
  return <span className="brand">ration<span>opt</span><b>.</b></span>;
}

export function Story({ signedIn = false }: { signedIn?: boolean }) {
  const story = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [menu, setMenu] = useState(false);

  function goTo(index: number) {
    setMenu(false);
    if (story.current && stage.current) scrollToChapter(story.current, stage.current, index);
  }

  useLayoutEffect(() => {
    if (story.current && stage.current) return startStoryMotion(story.current, stage.current, setActive);
  }, []);

  const intro = active === 0;
  return <section className="story" ref={story} id="home" aria-label="О RationOpt">
    <div className="stage" ref={stage}>
      <header className="story-nav">
        <button className="brand-button" onClick={() => goTo(0)} aria-label="RationOpt, начало"><Brand /></button>
        <div className="nav-links">
          <button className="text-link" onClick={() => goTo(1)}>Как это работает</button>
          {!demoMode && <a className="login-link" href={signedIn ? "#saved" : "#login"}>{signedIn ? 'Мои рационы' : 'Войти'}</a>}
          <a className="nav-cta" href={destination}>{demoMode ? 'Посмотреть меню' : 'Собрать меню'} <Arrow /></a>
          <button className="menu-toggle" aria-label={menu ? 'Закрыть меню' : 'Открыть меню'} aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <span>×</span> : <span className="menu-lines" />}</button>
        </div>
        {menu && <nav className="menu-popover" aria-label="Навигация по истории">
          {titles.map((title, index) => <button key={title} onClick={() => goTo(index)}>{title}</button>)}
          {!demoMode && <a href={signedIn ? "#saved" : "#login"} onClick={() => setMenu(false)}>{signedIn ? 'Мои рационы' : 'Войти в аккаунт'}</a>}
          <a href={destination} onClick={() => setMenu(false)}>{demoMode ? 'Посмотреть меню' : 'Собрать меню'} <Arrow /></a>
        </nav>}
      </header>
      <div className="scene scene-hero" data-scene="0" aria-hidden="true"><div className="oversized hero-word">РАЦИОН.</div></div>
      <div className="scene scene-goals" data-scene="1" aria-hidden="true"><div className="goals-split" /><div className="oversized goals-word">БАЛАНС.</div></div>
      <div className="scene scene-basket" data-scene="2" aria-hidden={active !== 2}>
        <div className="oversized basket-word" aria-hidden="true">ПОКУПКИ.</div>
        <img className="basket-food" src={`${base}images/groceries.webp`} alt="Бумажная сумка с продуктами для домашнего питания" />
      </div>
      <div className="scene scene-final" data-scene="3" aria-hidden={active !== 3}>
        <div className="oversized final-word" aria-hidden="true">МЕНЮ.</div>
        <img className="final-food" src={`${base}images/meals.webp`} alt="Три домашних блюда для завтрака, обеда и ужина" />
      </div>
      <div className="plate-slot plate-slot-hero" aria-hidden="true" />
      <div className="plate-slot plate-slot-goals" aria-hidden="true" />
      <div className="shared-plate" role="img" aria-label="Блюдо собирается из гречки, курицы, моркови и свежих овощей" aria-hidden={active >= 2}>
        <img className="plate-base" src={`${base}images/plate-empty.webp`} alt="" width="1448" height="1086" draggable={false} />
        <div className="food-piece food-grain" data-piece="grain" />
        <div className="food-piece food-carrot" data-piece="carrot" />
        <div className="food-piece food-chicken" data-piece="chicken" />
        <div className="food-piece food-salad" data-piece="salad" />
      </div>
      <div className="foreground-mask">
        <section className="scene scene-hero scene-foreground" data-scene="0" aria-hidden={!intro} inert={!intro}>
          <div className="hero-copy enter">
            <p className="eyebrow"><span /> Твой план питания</p>
            <h1>Рацион в<br />твоём <em>ритме.</em></h1>
            <p className="hero-description">Меню на день или неделю, которое учитывает твой бюджет и цели по КБЖУ.</p>
            <a href={destination} className="pill primary">{demoMode ? 'Посмотреть пример' : 'Составить рацион'} <Arrow /></a>
          </div>
        </section>
        <section className="scene scene-goals scene-foreground" data-scene="1" aria-hidden={active !== 1} inert={active !== 1}>
          <div className="goals-left">
            <p className="eyebrow"><span /> Твои параметры</p>
            <h2>Твоя<br /><em>цель.</em></h2>
            <p>Задай суточную калорийность, белки, жиры и углеводы.</p>
            <div className="example-target"><strong>2 200</strong><small>ккал в день</small></div>
            <span className="example-note">Пример цели</span>
          </div>
          <div className="goals-right">
            <h2>Твой<br /><em>бюджет.</em></h2>
            <p>Укажи, сколько хочешь потратить на продукты за весь период.</p>
            <div className="example-target"><strong>5 000 ₽</strong><small>на неделю</small></div>
            <span className="example-note">Пример бюджета</span>
          </div>
        </section>
        <section className="scene scene-basket scene-foreground" data-scene="2" aria-hidden={active !== 2} inert={active !== 2}>
          <div className="basket-copy">
            <p className="eyebrow"><span /> Один список покупок</p>
            <h2>Всё уже<br /><em>посчитано.</em></h2>
            <p>Алгоритм учитывает целые упаковки и объединяет ингредиенты всех блюд в одну корзину.</p>
            <div className="basket-equation"><span>150 + 200 + 150 г</span><i>→</i><strong>1 пачка<br /><small>500 г</small></strong></div>
          </div>
          <div className="basket-callouts">
            <span className="callout callout-top">Целые упаковки</span><span className="callout callout-middle">Общий чек</span><span className="callout callout-bottom">Остатки продуктов</span>
          </div>
        </section>
        <section className="scene scene-final scene-foreground" data-scene="3" aria-hidden={active !== 3} inert={active !== 3}>
          <div className="final-copy">
            <p className="eyebrow"><span /> 1 или 7 дней</p>
            <h2>Готово.<br /><em>К столу!</em></h2>
            <p>Получи меню с порциями, рецептами и покупками. Меняй блюда в недельном плане.</p>
            <a href={destination} className="pill final-cta">{demoMode ? 'Посмотреть пример' : 'Собрать своё меню'} <Arrow /></a>
          </div>
        </section>
      </div>
      <div className="story-bottom">
        <button className="scroll-hint" onClick={() => active === 3 ? location.assign(destination) : goTo(active + 1)}><span className="down-ring">↓</span><span>{active === 3 ? 'К планировщику' : active === 0 ? 'Листай, чтобы собрать блюдо' : 'Листай, чтобы узнать больше'}</span></button>
        <nav className="progress" aria-label="Разделы истории">{titles.map((title, i) => <button key={title} aria-label={title} aria-current={active === i ? 'step' : undefined} onClick={() => goTo(i)}><span className="progress-track"><i className="progress-fill" /></span></button>)}</nav>
        <span className="chapter">{titles[active]}</span>
      </div>
    </div>
  </section>;
}
