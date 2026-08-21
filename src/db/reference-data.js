// Static catalogue for the demo restaurant group: ingredients, suppliers,
// menu + recipes, staffing model and the daily checklists.
// Costs are in INR and reflect a mid-market Indian multi-cuisine restaurant.

export const RESTAURANTS = [
  { code: 'BLR-IND', name: 'Indiranagar', region: 'Bangalore', city: 'Bengaluru', seats: 86, opened_on: '2019-11-08', scale: 1.0 },
  { code: 'BLR-KOR', name: 'Koramangala', region: 'Bangalore', city: 'Bengaluru', seats: 64, opened_on: '2021-06-19', scale: 0.58 },
  { code: 'HYD-JUB', name: 'Jubilee Hills', region: 'Hyderabad', city: 'Hyderabad', seats: 72, opened_on: '2022-09-02', scale: 0.44 },
];

// name, category, unit, unit_cost, min_stock, max_stock, shelf_life_days
export const INGREDIENTS = [
  ['Chicken', 'meat', 'kg', 269, 20, 70, 3],
  ['Mutton', 'meat', 'kg', 806, 6, 22, 3],
  ['Prawns', 'meat', 'kg', 582, 4, 14, 2],
  ['Fish', 'meat', 'kg', 358, 5, 18, 2],
  ['Egg', 'meat', 'pcs', 8, 80, 400, 14],
  ['Milk', 'dairy', 'l', 69, 25, 90, 3],
  ['Curd', 'dairy', 'kg', 90, 12, 45, 5],
  ['Butter', 'dairy', 'kg', 582, 3, 12, 30],
  ['Paneer', 'dairy', 'kg', 381, 6, 22, 4],
  ['Cheese', 'dairy', 'kg', 470, 2, 9, 21],
  ['Cream', 'dairy', 'l', 246, 3, 11, 10],
  ['Basmati Rice', 'grain', 'kg', 108, 45, 160, 180],
  ['Wheat Flour', 'grain', 'kg', 47, 20, 85, 90],
  ['Maida', 'grain', 'kg', 52, 15, 60, 90],
  ['Onion', 'produce', 'kg', 38, 30, 110, 14],
  ['Tomato', 'produce', 'kg', 43, 22, 85, 7],
  ['Potato', 'produce', 'kg', 31, 22, 85, 21],
  ['Capsicum', 'produce', 'kg', 67, 6, 22, 7],
  ['Coriander', 'produce', 'kg', 101, 2, 9, 3],
  ['Mint', 'produce', 'kg', 123, 1, 5, 3],
  ['Green Chilli', 'produce', 'kg', 78, 2, 9, 7],
  ['Ginger', 'produce', 'kg', 134, 3, 11, 14],
  ['Garlic', 'produce', 'kg', 202, 3, 12, 21],
  ['Lemon', 'produce', 'pcs', 6, 40, 180, 10],
  ['Curry Leaves', 'produce', 'kg', 112, 1, 4, 5],
  ['Refined Oil', 'grocery', 'l', 166, 18, 65, 120],
  ['Ghee', 'grocery', 'kg', 717, 4, 14, 180],
  ['Biryani Masala', 'grocery', 'kg', 538, 1, 6, 180],
  ['Garam Masala', 'grocery', 'kg', 582, 1, 5, 180],
  ['Red Chilli Powder', 'grocery', 'kg', 358, 2, 9, 180],
  ['Turmeric', 'grocery', 'kg', 291, 1, 5, 180],
  ['Cashew', 'grocery', 'kg', 874, 2, 9, 90],
  ['Sugar', 'grocery', 'kg', 52, 12, 45, 365],
  ['Salt', 'grocery', 'kg', 25, 6, 22, 365],
  ['Tea Powder', 'grocery', 'kg', 470, 1, 6, 180],
  ['Coffee Powder', 'grocery', 'kg', 694, 1, 5, 180],
  ['Soft Drink Bottle', 'grocery', 'pcs', 31, 70, 320, 180],
  ['Delivery Box', 'packaging', 'pcs', 10, 250, 1400, 999],
  ['Carry Bag', 'packaging', 'pcs', 3.4, 350, 2200, 999],
  ['Cutlery Set', 'packaging', 'pcs', 4.5, 250, 1600, 999],
];

// name, category, contact, payment_terms_days, lead_time_days, supplies[]
export const SUPPLIERS = [
  ['Sri Balaji Poultry', 'meat', '+91 98450 11234', 7, 1, ['Chicken', 'Egg']],
  ['Coastal Meats & Seafood', 'meat', '+91 98450 22456', 14, 1, ['Mutton', 'Prawns', 'Fish', 'Chicken']],
  ['Nandini Dairy Distributors', 'dairy', '+91 98450 33678', 7, 1, ['Milk', 'Curd', 'Butter', 'Paneer', 'Cheese', 'Cream']],
  ['KR Market Fresh Produce', 'produce', '+91 98450 44890', 3, 1, ['Onion', 'Tomato', 'Potato', 'Capsicum', 'Coriander', 'Mint', 'Green Chilli', 'Ginger', 'Garlic', 'Lemon', 'Curry Leaves']],
  ['Annapurna Wholesale Grocers', 'grocery', '+91 98450 55012', 21, 2, ['Basmati Rice', 'Wheat Flour', 'Maida', 'Refined Oil', 'Ghee', 'Biryani Masala', 'Garam Masala', 'Red Chilli Powder', 'Turmeric', 'Cashew', 'Sugar', 'Salt', 'Tea Powder', 'Coffee Powder', 'Soft Drink Bottle']],
  ['PackRight Supplies', 'packaging', '+91 98450 66234', 30, 3, ['Delivery Box', 'Carry Bag', 'Cutlery Set']],
];

// A second source for the high-spend items, so supplier comparison has something to say.
export const SECONDARY_SOURCING = {
  Chicken: 'Coastal Meats & Seafood',
  Paneer: 'Annapurna Wholesale Grocers',
};

// name, category, price, prep_minutes, popularity weight, recipe [[ingredient, qty]]
export const MENU = [
  ['Chicken Biryani', 'Biryani', 280, 14, 100, [
    ['Chicken', 0.2], ['Basmati Rice', 0.15], ['Onion', 0.06], ['Curd', 0.04], ['Ghee', 0.012],
    ['Biryani Masala', 0.005], ['Refined Oil', 0.015], ['Mint', 0.004], ['Coriander', 0.004],
    ['Cashew', 0.004], ['Lemon', 0.4], ['Ginger', 0.006], ['Garlic', 0.008], ['Green Chilli', 0.005],
    ['Garam Masala', 0.003], ['Salt', 0.004],
  ]],
  ['Mutton Biryani', 'Biryani', 420, 18, 42, [
    ['Mutton', 0.18], ['Basmati Rice', 0.15], ['Onion', 0.07], ['Curd', 0.05], ['Ghee', 0.015],
    ['Biryani Masala', 0.006], ['Refined Oil', 0.015], ['Mint', 0.005], ['Coriander', 0.004],
    ['Cashew', 0.005], ['Ginger', 0.007], ['Garlic', 0.009], ['Green Chilli', 0.005], ['Salt', 0.004],
  ]],
  ['Veg Biryani', 'Biryani', 220, 12, 38, [
    ['Basmati Rice', 0.15], ['Potato', 0.05], ['Capsicum', 0.04], ['Onion', 0.05], ['Curd', 0.03],
    ['Ghee', 0.01], ['Biryani Masala', 0.005], ['Cashew', 0.004], ['Mint', 0.003], ['Salt', 0.004],
  ]],
  ['Prawn Biryani', 'Biryani', 380, 16, 14, [
    ['Prawns', 0.15], ['Basmati Rice', 0.15], ['Onion', 0.06], ['Curd', 0.03], ['Ghee', 0.012],
    ['Biryani Masala', 0.005], ['Coriander', 0.004], ['Garlic', 0.008], ['Salt', 0.004],
  ]],
  ['Chicken 65', 'Starters', 260, 11, 66, [
    ['Chicken', 0.18], ['Maida', 0.03], ['Curd', 0.02], ['Refined Oil', 0.05], ['Red Chilli Powder', 0.006],
    ['Curry Leaves', 0.004], ['Ginger', 0.005], ['Garlic', 0.006], ['Salt', 0.003],
  ]],
  ['Paneer Tikka', 'Starters', 290, 13, 48, [
    ['Paneer', 0.18], ['Curd', 0.04], ['Capsicum', 0.04], ['Onion', 0.03], ['Butter', 0.012],
    ['Garam Masala', 0.004], ['Red Chilli Powder', 0.004], ['Salt', 0.003],
  ]],
  ['Chilli Chicken', 'Starters', 270, 12, 52, [
    ['Chicken', 0.17], ['Capsicum', 0.05], ['Onion', 0.04], ['Maida', 0.02], ['Refined Oil', 0.04],
    ['Green Chilli', 0.008], ['Garlic', 0.007], ['Salt', 0.003],
  ]],
  ['Prawn Koliwada', 'Starters', 340, 14, 12, [
    ['Prawns', 0.15], ['Maida', 0.025], ['Refined Oil', 0.05], ['Red Chilli Powder', 0.005], ['Salt', 0.003],
  ]],
  ['Fish Fry', 'Starters', 310, 13, 18, [
    ['Fish', 0.2], ['Refined Oil', 0.045], ['Red Chilli Powder', 0.005], ['Turmeric', 0.002],
    ['Curry Leaves', 0.003], ['Salt', 0.003],
  ]],
  ['Butter Chicken', 'Main Course', 340, 16, 58, [
    ['Chicken', 0.22], ['Tomato', 0.12], ['Butter', 0.03], ['Cream', 0.04], ['Cashew', 0.015],
    ['Onion', 0.05], ['Garam Masala', 0.004], ['Ginger', 0.006], ['Garlic', 0.008], ['Salt', 0.003],
  ]],
  ['Paneer Butter Masala', 'Main Course', 300, 14, 44, [
    ['Paneer', 0.16], ['Tomato', 0.11], ['Butter', 0.025], ['Cream', 0.035], ['Cashew', 0.014],
    ['Onion', 0.045], ['Garam Masala', 0.004], ['Salt', 0.003],
  ]],
  ['Mutton Rogan Josh', 'Main Course', 430, 22, 16, [
    ['Mutton', 0.2], ['Curd', 0.05], ['Onion', 0.07], ['Ghee', 0.015], ['Garam Masala', 0.005],
    ['Red Chilli Powder', 0.006], ['Ginger', 0.007], ['Garlic', 0.009], ['Salt', 0.004],
  ]],
  ['Dal Tadka', 'Main Course', 180, 10, 56, [
    ['Ghee', 0.012], ['Tomato', 0.05], ['Onion', 0.03], ['Turmeric', 0.002], ['Green Chilli', 0.004],
    ['Coriander', 0.003], ['Salt', 0.003], ['Garlic', 0.004],
  ]],
  ['Veg Kolhapuri', 'Main Course', 240, 13, 22, [
    ['Potato', 0.06], ['Capsicum', 0.05], ['Tomato', 0.07], ['Onion', 0.05], ['Refined Oil', 0.02],
    ['Garam Masala', 0.004], ['Salt', 0.003],
  ]],
  ['Butter Naan', 'Breads', 60, 5, 120, [
    ['Maida', 0.08], ['Butter', 0.008], ['Milk', 0.02], ['Salt', 0.002],
  ]],
  ['Tandoori Roti', 'Breads', 40, 4, 78, [
    ['Wheat Flour', 0.07], ['Salt', 0.002], ['Butter', 0.003],
  ]],
  ['Garlic Naan', 'Breads', 75, 6, 64, [
    ['Maida', 0.08], ['Butter', 0.01], ['Garlic', 0.006], ['Coriander', 0.002], ['Milk', 0.02],
  ]],
  ['Jeera Rice', 'Rice', 160, 8, 40, [
    ['Basmati Rice', 0.13], ['Ghee', 0.01], ['Salt', 0.002],
  ]],
  ['Curd Rice', 'Rice', 140, 6, 26, [
    ['Basmati Rice', 0.12], ['Curd', 0.09], ['Curry Leaves', 0.002], ['Salt', 0.002],
  ]],
  ['Gulab Jamun', 'Desserts', 110, 4, 46, [
    ['Maida', 0.03], ['Milk', 0.06], ['Sugar', 0.06], ['Ghee', 0.012],
  ]],
  ['Phirni', 'Desserts', 130, 5, 18, [
    ['Milk', 0.15], ['Sugar', 0.04], ['Basmati Rice', 0.02], ['Cashew', 0.006],
  ]],
  ['Masala Chai', 'Beverages', 45, 3, 88, [
    ['Milk', 0.12], ['Tea Powder', 0.006], ['Sugar', 0.012], ['Ginger', 0.002],
  ]],
  ['Filter Coffee', 'Beverages', 60, 3, 54, [
    ['Milk', 0.13], ['Coffee Powder', 0.008], ['Sugar', 0.012],
  ]],
  ['Soft Drink', 'Beverages', 70, 1, 72, [
    ['Soft Drink Bottle', 1],
  ]],
  ['Fresh Lime Soda', 'Beverages', 80, 3, 34, [
    ['Lemon', 1.5], ['Sugar', 0.02], ['Soft Drink Bottle', 0.4],
  ]],
];

// Packaging is consumed per order rather than per dish.
export const PACKAGING_PER_ORDER = {
  delivery_app: [['Delivery Box', 1.6], ['Carry Bag', 1], ['Cutlery Set', 1.2]],
  website: [['Delivery Box', 1.6], ['Carry Bag', 1], ['Cutlery Set', 1.2]],
  takeaway: [['Delivery Box', 1.2], ['Carry Bag', 1]],
  phone: [['Delivery Box', 1.4], ['Carry Bag', 1]],
  dine_in: [],
};

export const CHANNELS = [
  { key: 'dine_in', label: 'Dine-in', share: 0.42, commission: 0, aov: 1.12 },
  { key: 'takeaway', label: 'Takeaway', share: 0.16, commission: 0, aov: 0.78 },
  { key: 'delivery_app', label: 'Delivery marketplace', share: 0.29, commission: 0.22, aov: 0.97 },
  { key: 'website', label: 'Own website / app', share: 0.09, commission: 0.03, aov: 1.02 },
  { key: 'phone', label: 'Phone orders', share: 0.04, commission: 0, aov: 0.9 },
];

export const PAYMENT_MIX = {
  dine_in: [['upi', 0.44], ['card', 0.33], ['cash', 0.23]],
  takeaway: [['upi', 0.52], ['cash', 0.34], ['card', 0.14]],
  delivery_app: [['online', 1]],
  website: [['online', 0.82], ['upi', 0.18]],
  phone: [['cash', 0.66], ['upi', 0.34]],
};

// role, department, daily_wage, count at the flagship branch (scaled per branch)
export const STAFF_MODEL = [
  ['Head Chef', 'kitchen', 3200, 1],
  ['Sous Chef', 'kitchen', 2000, 2],
  ['Cook', 'kitchen', 1250, 7],
  ['Kitchen Helper', 'kitchen', 900, 4],
  ['Restaurant Manager', 'management', 2900, 1],
  ['Shift Supervisor', 'management', 1700, 1],
  ['Server', 'service', 1000, 8],
  ['Cashier', 'service', 1150, 2],
  ['Cleaner', 'cleaning', 800, 3],
];

// Headcount the shift needs to run properly, matched to the roster above.
export const SHIFT_REQUIREMENTS = [
  ['morning', 'kitchen', 6], ['morning', 'service', 4], ['morning', 'cleaning', 1], ['morning', 'management', 1],
  ['evening', 'kitchen', 7], ['evening', 'service', 5], ['evening', 'cleaning', 2], ['evening', 'management', 1],
];

export const FIRST_NAMES = ['Arun', 'Suresh', 'Ramesh', 'Kavya', 'Priya', 'Manoj', 'Deepa', 'Vinay', 'Rahul', 'Sneha',
  'Imran', 'Farhan', 'Lakshmi', 'Naveen', 'Ganesh', 'Pooja', 'Sandeep', 'Anita', 'Vikram', 'Divya',
  'Rohit', 'Meena', 'Kiran', 'Ashwin', 'Shalini', 'Prakash', 'Nithya', 'Balaji', 'Harish', 'Rekha',
  'Sridhar', 'Ayesha', 'Joseph', 'Mahesh', 'Sunita', 'Tarun', 'Geeta', 'Zoya', 'Bhaskar', 'Latha'];
export const LAST_NAMES = ['Kumar', 'Reddy', 'Sharma', 'Iyer', 'Nair', 'Rao', 'Shetty', 'Gowda', 'Khan', 'Menon',
  'Patil', 'Das', 'Pillai', 'Joshi', 'Verma', 'Hegde'];

export const CHECKLISTS = [
  { name: 'Opening checklist', phase: 'opening', role: 'Restaurant Manager', items: [
    'Restaurant cleaned and set up',
    'Kitchen equipment checked',
    'Refrigerator temperature logged',
    'Inventory received and put away',
    'Cash float verified',
    'Staff attendance completed',
    'POS terminal operational',
    'Delivery platforms switched on',
    'Menu availability updated',
    'Gas and water supply checked',
    'Prep list handed to kitchen',
    'Washrooms checked',
  ] },
  { name: 'Closing checklist', phase: 'closing', role: 'Shift Supervisor', items: [
    'Cash reconciled and deposited',
    'Closing inventory counted',
    'Wastage recorded',
    'Kitchen deep cleaned',
    'Equipment switched off',
    'Pending orders closed',
    'Restaurant secured',
    'Next day prep list created',
    'Delivery platforms switched off',
    'Refrigerator temperature logged',
  ] },
];

export const FEEDBACK_TEMPLATES = [
  ['service_speed', 2, 'Waited 40 minutes for the biryani on a weekday. Too slow.'],
  ['service_speed', 2, 'Order took very long to arrive, food was lukewarm.'],
  ['service_speed', 3, 'Food was good but service was slow during the rush.'],
  ['service_speed', 1, 'Waited almost an hour. Nobody updated us.'],
  ['food_quality', 2, 'Biryani was dry today, not the usual quality.'],
  ['food_quality', 3, 'Curry was a bit too salty.'],
  ['packaging', 2, 'Gravy leaked all over the delivery bag.'],
  ['packaging', 3, 'Packaging could be better for curries.'],
  ['pricing', 3, 'Portion size has reduced for the same price.'],
  ['cleanliness', 2, 'Tables were not cleared quickly.'],
  ['praise', 5, 'Best biryani in the area. Consistently good.'],
  ['praise', 5, 'Great food and very polite staff.'],
  ['praise', 4, 'Good food, reasonable prices, will come back.'],
  ['praise', 4, 'Delivery was quick and food was hot.'],
  ['praise', 5, 'Butter chicken was excellent.'],
];

export const WASTAGE_REASONS = ['spoilage', 'overproduction', 'expired', 'prep_waste', 'returned', 'damaged'];

export const EXPENSE_MODEL = [
  ['rent', 'monthly', 285000],
  ['utilities', 'weekly', 21500],
  ['maintenance', 'weekly', 6800],
  ['repairs', 'occasional', 9400],
  ['petty_cash', 'daily', 1450],
  ['staff', 'monthly', 0],
];
