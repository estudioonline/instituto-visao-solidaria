-- 5 produtos iniciais do catálogo (fotos ilustrativas da Unsplash, licença gratuita)
INSERT INTO products (id, name, category, price, price_on_request, status, stock_quantity, minimum_stock, description, image_path, created_at, updated_at) VALUES
('p-redonda-metal-fina', 'Redonda Metal Fina', 'Óculos de grau', 289.90, 0, 'published', 5, 1,
 'Armação redonda em metal leve, com ponte delicada e plaquetas ajustáveis.',
 'https://images.unsplash.com/photo-1646084081219-1090f72a531c?w=800&h=534&fit=crop&crop=entropy&auto=format&q=75',
 '2026-12-02T12:00:05.000Z', '2026-12-02T12:00:05.000Z'),
('p-redonda-tartaruga', 'Redonda Tartaruga', 'Óculos de grau', 319.90, 0, 'published', 3, 1,
 'Acetato tartaruga com hastes finas. Um clássico que combina com tudo.',
 'https://images.unsplash.com/photo-1602703522866-fb486308da5d?w=800&h=534&fit=crop&crop=entropy&auto=format&q=75',
 '2026-12-02T12:00:04.000Z', '2026-12-02T12:00:04.000Z'),
('p-quadrada-acetato-preta', 'Quadrada Acetato Preta', 'Óculos de grau', 349.90, 0, 'published', 4, 1,
 'Armação quadrada encorpada em acetato preto, visual moderno e marcante.',
 'https://images.unsplash.com/photo-1619089661769-3101dbac9257?w=800&h=534&fit=crop&crop=entropy&auto=format&q=75',
 '2026-12-02T12:00:03.000Z', '2026-12-02T12:00:03.000Z'),
('p-retangular-prata-leve', 'Retangular Prata Leve', 'Óculos de grau', 259.90, 0, 'published', 6, 1,
 'Metal prateado ultraleve, discreta e confortável para usar o dia todo.',
 'https://images.unsplash.com/photo-1574065557312-b7cc977d8a89?w=800&h=534&fit=crop&crop=entropy&auto=format&q=75',
 '2026-12-02T12:00:02.000Z', '2026-12-02T12:00:02.000Z'),
('p-aviador-rose', 'Aviador Rosé', 'Óculos de sol', 399.90, 0, 'published', 2, 1,
 'Óculos de sol aviador com armação dourada e lentes rosé com proteção UV.',
 'https://images.unsplash.com/photo-1747731139250-61d1cd114862?w=800&h=534&fit=crop&crop=entropy&auto=format&q=75',
 '2026-12-02T12:00:01.000Z', '2026-12-02T12:00:01.000Z');

INSERT INTO inventory_movements (id, product_id, product_name, movement_type, previous_quantity, new_quantity, created_by, created_at) VALUES
('m-redonda-metal-fina', 'p-redonda-metal-fina', 'Redonda Metal Fina', 'cadastro', 0, 5, 'cadastro inicial', '2026-12-02T12:00:05.000Z'),
('m-redonda-tartaruga', 'p-redonda-tartaruga', 'Redonda Tartaruga', 'cadastro', 0, 3, 'cadastro inicial', '2026-12-02T12:00:04.000Z'),
('m-quadrada-acetato-preta', 'p-quadrada-acetato-preta', 'Quadrada Acetato Preta', 'cadastro', 0, 4, 'cadastro inicial', '2026-12-02T12:00:03.000Z'),
('m-retangular-prata-leve', 'p-retangular-prata-leve', 'Retangular Prata Leve', 'cadastro', 0, 6, 'cadastro inicial', '2026-12-02T12:00:02.000Z'),
('m-aviador-rose', 'p-aviador-rose', 'Aviador Rosé', 'cadastro', 0, 2, 'cadastro inicial', '2026-12-02T12:00:01.000Z');
