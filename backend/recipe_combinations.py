"""Compatible ingredients for dishes assembled from interchangeable components."""
from itertools import product


def combination_rows():
    for (fruit, product_name), (dairy, quantity, dressing) in product(
        [('яблоком', 'Яблоки'), ('черникой', 'Черника замороженная')],
        [('Тёплая овсянка с творогом', 130, 'Творог 5%'),
         ('Тёплая овсянка с йогуртом', 200, 'Йогурт натуральный 2%')],
    ):
        yield dict(
            name=f'{dairy} и {fruit}', meal='breakfast', cook_minutes=15,
            ingredients={'Овсяные хлопья': 65, dressing: quantity, product_name: 100, 'Миндаль': 12},
            instructions='Сварите овсянку на воде. Прогрейте нарезанное яблоко или ягоды отдельно. '
                         'В готовую кашу добавьте молочный продукт, фрукты или ягоды и рубленый миндаль.',
        )

    sides = [('рисом', 'Рис длиннозерный сухой'), ('гречкой', 'Гречка сухая')]
    vegetables = [('брокколи', 'Брокколи замороженная'), ('кабачком', 'Кабачок')]
    for (title, protein), (side, grain), (vegetable, vegetable_name) in product(
        [('Курица', 'Куриная грудка'), ('Индейка', 'Филе индейки')], sides, vegetables,
    ):
        yield dict(
            name=f'{title} с {side} и {vegetable}', meal='lunch', cook_minutes=30,
            ingredients={protein: 140, grain: 80, vegetable_name: 160, 'Масло подсолнечное': 10,
                         'Йогурт натуральный 2%': 70},
            instructions='Отварите крупу по инструкции на упаковке. Нарежьте птицу кубиками, '
                         'обжарьте на масле и доведите до полной готовности вместе с овощами. '
                         'Подавайте с крупой и йогуртом.',
        )

    for (title, protein), (side, garnish), (vegetable, vegetable_name) in product(
        [('Минтай', 'Филе минтая'), ('Горбуша', 'Филе горбуши')],
        [('гречкой', 'Гречка сухая'), ('картофелем', 'Картофель')],
        [('морковью', 'Морковь'), ('перцем', 'Перец сладкий')],
    ):
        yield dict(
            name=f'{title} с {side} и {vegetable}', meal='dinner', cook_minutes=35,
            ingredients={protein: 175, garnish: 280 if garnish == 'Картофель' else 75,
                         vegetable_name: 130, 'Масло подсолнечное': 11},
            instructions='Отварите гарнир. Смажьте филе и нарезанные овощи маслом. Запеките '
                         'при 190 °C до полной готовности рыбы и мягкости овощей. Подавайте вместе.',
        )
