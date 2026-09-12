'use client';

/**
 * Shared CRM & Credit Ledger Store for BistroOS.
 *
 * Provides a single source of truth for:
 * - Customer profiles & segments
 * - Customer credit ledgers (Udhaar tracking)
 * - Order & food consumption history per customer
 * - Real-time linkage between Cashier (Dine-In & Delivery) and CRM module
 */

import { useState, useEffect } from 'react';

/* ---------------------------------- Types --------------------------------- */

export type SegmentType = 'VIP' | 'Regular' | 'New' | 'At Risk' | 'Lost' | 'Corporate' | 'Family' | 'Custom';
export type CustomerStatus = 'Active' | 'Inactive' | 'Blacklisted';

export interface Customer {
  id: number;
  name: string;
  email: string;
  phone: string;
  avatar: string;
  dateOfBirth: string | null;
  anniversary: string | null;
  address: string;
  city: string;
  zipCode: string;
  segment: SegmentType;
  totalOrders: number;
  totalSpent: number;
  averageOrderValue: number;
  lastOrderDate: string | null;
  lastVisitDate: string | null;
  favoriteItems: string[];
  dietaryPreferences: string[];
  allergies: string[];
  creditBalance: number;
  creditLimit: number;
  loyaltyPoints: number;
  referralCount: number;
  notes: string;
  tags: string[];
  createdAt: string;
  status: CustomerStatus;
}

export type CreditType =
  | 'Credit Added'
  | 'Credit Used'
  | 'Payment Received'
  | 'Refund Issued'
  | 'Adjustment';

export interface CreditTransaction {
  id: number;
  customerId: number;
  date: string;
  type: CreditType;
  amount: number;
  balanceAfter: number;
  description: string;
  orderId: number | null;
  staffName: string;
}

export type SegmentDefType =
  | 'VIP'
  | 'Regular'
  | 'New'
  | 'At Risk'
  | 'Lost'
  | 'Corporate'
  | 'Family'
  | 'Custom';

export interface SegmentRule {
  field:
    | 'totalSpent'
    | 'totalOrders'
    | 'lastOrderDate'
    | 'averageOrderValue'
    | 'loyaltyPoints'
    | 'city'
    | 'tags';
  operator: '>' | '<' | '>=' | '<=' | '==' | 'contains';
  value: string | number;
}

export interface Segment {
  id: number;
  name: string;
  type: SegmentDefType;
  description: string;
  criteria: string;
  customerCount: number;
  totalRevenue: number;
  avgOrderValue: number;
  color: string;
  autoAssign: boolean;
  rules: SegmentRule[];
}

export type FeedbackCategory =
  | 'Food Quality'
  | 'Service'
  | 'Ambiance'
  | 'Delivery'
  | 'Value'
  | 'Overall';
export type Sentiment = 'Positive' | 'Neutral' | 'Negative';

export interface Feedback {
  id: number;
  customerId: number;
  customerName: string;
  orderId: string | null;
  date: string;
  rating: number;
  category: FeedbackCategory;
  comment: string;
  sentiment: Sentiment;
  isPublic: boolean;
  response: string | null;
  respondedBy: string | null;
  respondedAt: string | null;
  helpful: number;
}

export type ComplaintCategory =
  | 'Food Quality'
  | 'Service'
  | 'Delivery'
  | 'Billing'
  | 'Hygiene'
  | 'Other';
export type Priority = 'Low' | 'Medium' | 'High' | 'Critical';
export type ComplaintStatus =
  | 'Open'
  | 'In Progress'
  | 'Resolved'
  | 'Escalated'
  | 'Closed';

export interface Complaint {
  id: number;
  customerId: number;
  customerName: string;
  orderId: string | null;
  date: string;
  category: ComplaintCategory;
  priority: Priority;
  status: ComplaintStatus;
  subject: string;
  description: string;
  assignedTo: string | null;
  resolution: string | null;
  resolvedAt: string | null;
  compensation: number;
  followUpDate: string | null;
}

/* ------------------------------- Seed Data -------------------------------- */

const SEED_CUSTOMERS: Customer[] = [
  { id: 100, name: 'Customer (...4708)', email: 'customer4708@email.com', phone: '03164604708', avatar: 'C4', dateOfBirth: null, anniversary: null, address: 'Main Bazar', city: 'Lahore', zipCode: '54000', segment: 'Regular', totalOrders: 5, totalSpent: 2450.0, averageOrderValue: 490.0, lastOrderDate: '2026-08-10', lastVisitDate: '2026-08-10', favoriteItems: ['Zinger Burger', 'Fries'], dietaryPreferences: [], allergies: [], creditBalance: 0.0, creditLimit: 200.0, loyaltyPoints: 245, referralCount: 0, notes: 'Saved customer', tags: [], createdAt: '2026-08-01', status: 'Active' },
  { id: 101, name: 'Customer (...4567)', email: 'customer4567@email.com', phone: '03001234567', avatar: 'C5', dateOfBirth: null, anniversary: null, address: 'Gulberg', city: 'Lahore', zipCode: '54000', segment: 'VIP', totalOrders: 12, totalSpent: 6200.0, averageOrderValue: 516.0, lastOrderDate: '2026-08-09', lastVisitDate: '2026-08-09', favoriteItems: ['Pizza', 'Wings'], dietaryPreferences: [], allergies: [], creditBalance: 0.0, creditLimit: 500.0, loyaltyPoints: 620, referralCount: 1, notes: 'Saved customer', tags: [], createdAt: '2026-07-15', status: 'Active' },
  { id: 1, name: 'John Doe', email: 'john@email.com', phone: '+15550101', avatar: 'JD', dateOfBirth: '1988-08-22', anniversary: null, address: '123 Main St', city: 'New York', zipCode: '10001', segment: 'VIP', totalOrders: 47, totalSpent: 2840.0, averageOrderValue: 60.43, lastOrderDate: '2026-08-08', lastVisitDate: '2026-08-08', favoriteItems: ['Margherita Pizza', 'Tiramisu'], dietaryPreferences: [], allergies: ['Peanuts'], creditBalance: 125.0, creditLimit: 500.0, loyaltyPoints: 2840, referralCount: 3, notes: 'Loyal since 2019', tags: ['Birthday Month'], createdAt: '2019-03-15', status: 'Active' },
  { id: 2, name: 'Jane Smith', email: 'jane@email.com', phone: '+15550102', avatar: 'JS', dateOfBirth: '1990-02-14', anniversary: '2015-06-10', address: '456 Oak Ave', city: 'New York', zipCode: '10016', segment: 'VIP', totalOrders: 62, totalSpent: 4100.0, averageOrderValue: 66.13, lastOrderDate: '2026-08-07', lastVisitDate: '2026-08-07', favoriteItems: ['Pasta Carbonara', 'Red Wine'], dietaryPreferences: ['Gluten-Free'], allergies: [], creditBalance: 0.0, creditLimit: 500.0, loyaltyPoints: 4100, referralCount: 5, notes: 'Corporate client', tags: ['Corporate'], createdAt: '2020-01-10', status: 'Active' },
  { id: 3, name: 'Mike Johnson', email: 'mike@email.com', phone: '+15550103', avatar: 'MJ', dateOfBirth: null, anniversary: null, address: '789 Pine Rd', city: 'Brooklyn', zipCode: '11201', segment: 'Regular', totalOrders: 23, totalSpent: 920.0, averageOrderValue: 40.0, lastOrderDate: '2026-08-05', lastVisitDate: '2026-08-05', favoriteItems: ['Burger', 'Fries'], dietaryPreferences: [], allergies: ['Shellfish'], creditBalance: -45.5, creditLimit: 200.0, loyaltyPoints: 920, referralCount: 1, notes: 'Prefers window seating', tags: [], createdAt: '2021-06-20', status: 'Active' },
  { id: 4, name: 'Sarah Lee', email: 'sarah@email.com', phone: '+15550104', avatar: 'SL', dateOfBirth: '1992-11-30', anniversary: '2018-08-15', address: '321 Elm St', city: 'New York', zipCode: '10021', segment: 'VIP', totalOrders: 38, totalSpent: 2150.0, averageOrderValue: 56.58, lastOrderDate: '2026-08-09', lastVisitDate: '2026-08-09', favoriteItems: ['Caesar Salad', 'Soup'], dietaryPreferences: ['Vegetarian'], allergies: [], creditBalance: 78.0, creditLimit: 300.0, loyaltyPoints: 2150, referralCount: 2, notes: 'Anniversary on Aug 15', tags: ['Anniversary'], createdAt: '2020-11-05', status: 'Active' },
  { id: 5, name: 'Tom Brown', email: 'tom@email.com', phone: '+15550105', avatar: 'TB', dateOfBirth: null, anniversary: null, address: '555 Maple Dr', city: 'Queens', zipCode: '11101', segment: 'At Risk', totalOrders: 8, totalSpent: 320.0, averageOrderValue: 40.0, lastOrderDate: '2026-07-15', lastVisitDate: '2026-07-15', favoriteItems: ['Steak'], dietaryPreferences: [], allergies: [], creditBalance: 0.0, creditLimit: 100.0, loyaltyPoints: 320, referralCount: 0, notes: "Hasn't visited in 3 weeks", tags: [], createdAt: '2022-03-12', status: 'Active' },
  { id: 6, name: 'Anna White', email: 'anna@email.com', phone: '+15550106', avatar: 'AW', dateOfBirth: null, anniversary: null, address: '222 Cedar Ln', city: 'New York', zipCode: '10013', segment: 'New', totalOrders: 3, totalSpent: 145.0, averageOrderValue: 48.33, lastOrderDate: '2026-08-09', lastVisitDate: '2026-08-09', favoriteItems: ['Sushi Roll'], dietaryPreferences: [], allergies: [], creditBalance: 25.0, creditLimit: 100.0, loyaltyPoints: 145, referralCount: 0, notes: 'First visit last week', tags: ['New Customer'], createdAt: '2026-08-02', status: 'Active' },
  { id: 7, name: 'Robert Chen', email: 'robert@email.com', phone: '+15550107', avatar: 'RC', dateOfBirth: null, anniversary: null, address: '444 Birch St', city: 'Brooklyn', zipCode: '11211', segment: 'Regular', totalOrders: 19, totalSpent: 780.0, averageOrderValue: 41.05, lastOrderDate: '2026-08-06', lastVisitDate: '2026-08-06', favoriteItems: ['Chicken Tikka'], dietaryPreferences: [], allergies: [], creditBalance: 0.0, creditLimit: 200.0, loyaltyPoints: 780, referralCount: 1, notes: 'Lives nearby', tags: [], createdAt: '2021-09-18', status: 'Active' },
  { id: 8, name: 'Maria Garcia', email: 'maria@email.com', phone: '+15550108', avatar: 'MG', dateOfBirth: null, anniversary: null, address: '777 Spruce Ave', city: 'New York', zipCode: '10012', segment: 'Lost', totalOrders: 12, totalSpent: 480.0, averageOrderValue: 40.0, lastOrderDate: '2026-06-20', lastVisitDate: '2026-06-20', favoriteItems: ['Vegan Bowl'], dietaryPreferences: ['Vegan'], allergies: [], creditBalance: 0.0, creditLimit: 100.0, loyaltyPoints: 480, referralCount: 0, notes: 'No visit in 2 months', tags: [], createdAt: '2021-01-25', status: 'Inactive' },
  { id: 9, name: 'Alex Turner', email: 'alex@email.com', phone: '+15550109', avatar: 'AT', dateOfBirth: null, anniversary: null, address: '888 Willow Rd', city: 'Queens', zipCode: '11106', segment: 'Regular', totalOrders: 15, totalSpent: 650.0, averageOrderValue: 43.33, lastOrderDate: '2026-08-04', lastVisitDate: '2026-08-04', favoriteItems: ['Pepperoni Pizza'], dietaryPreferences: [], allergies: [], creditBalance: -12.0, creditLimit: 150.0, loyaltyPoints: 650, referralCount: 0, notes: 'Student discount eligible', tags: ['Student'], createdAt: '2022-07-30', status: 'Active' },
  { id: 10, name: 'Nina Patel', email: 'nina@email.com', phone: '+15550110', avatar: 'NP', dateOfBirth: null, anniversary: null, address: '999 Aspen Dr', city: 'New York', zipCode: '10014', segment: 'VIP', totalOrders: 55, totalSpent: 3680.0, averageOrderValue: 66.91, lastOrderDate: '2026-08-08', lastVisitDate: '2026-08-08', favoriteItems: ['Pad Thai', 'Spring Rolls'], dietaryPreferences: [], allergies: ['Dairy'], creditBalance: 200.0, creditLimit: 500.0, loyaltyPoints: 3680, referralCount: 4, notes: 'Family of 4', tags: ['Family'], createdAt: '2019-08-14', status: 'Active' },
  { id: 11, name: 'Chris Martin', email: 'chris@email.com', phone: '+15550111', avatar: 'CM', dateOfBirth: null, anniversary: null, address: '111 Poplar St', city: 'Brooklyn', zipCode: '11215', segment: 'New', totalOrders: 2, totalSpent: 89.0, averageOrderValue: 44.5, lastOrderDate: '2026-08-01', lastVisitDate: '2026-08-01', favoriteItems: ['Fish & Chips'], dietaryPreferences: [], allergies: [], creditBalance: 0.0, creditLimit: 100.0, loyaltyPoints: 89, referralCount: 0, notes: 'Referred by John Doe', tags: ['Referred'], createdAt: '2026-08-01', status: 'Active' },
  { id: 12, name: 'Emma Wilson', email: 'emma@email.com', phone: '+15550112', avatar: 'EW', dateOfBirth: null, anniversary: null, address: '333 Hickory Ln', city: 'New York', zipCode: '10023', segment: 'Regular', totalOrders: 28, totalSpent: 1340.0, averageOrderValue: 47.86, lastOrderDate: '2026-08-07', lastVisitDate: '2026-08-07', favoriteItems: ['Cheesecake', 'Coffee'], dietaryPreferences: [], allergies: [], creditBalance: 50.0, creditLimit: 200.0, loyaltyPoints: 1340, referralCount: 2, notes: 'Coffee enthusiast', tags: [], createdAt: '2020-05-22', status: 'Active' },
  { id: 13, name: 'Daniel Kim', email: 'daniel@email.com', phone: '+15550113', avatar: 'DK', dateOfBirth: null, anniversary: null, address: '666 Redwood Ave', city: 'Queens', zipCode: '11102', segment: 'At Risk', totalOrders: 6, totalSpent: 240.0, averageOrderValue: 40.0, lastOrderDate: '2026-07-20', lastVisitDate: '2026-07-20', favoriteItems: ['Ramen'], dietaryPreferences: [], allergies: [], creditBalance: 0.0, creditLimit: 100.0, loyaltyPoints: 240, referralCount: 0, notes: 'Used to visit weekly', tags: [], createdAt: '2022-11-10', status: 'Active' },
  { id: 14, name: 'Lisa Wong', email: 'lisa@email.com', phone: '+15550114', avatar: 'LW', dateOfBirth: '1985-12-01', anniversary: null, address: '444 Cypress Dr', city: 'New York', zipCode: '10019', segment: 'VIP', totalOrders: 41, totalSpent: 2580.0, averageOrderValue: 62.93, lastOrderDate: '2026-08-09', lastVisitDate: '2026-08-09', favoriteItems: ['Dim Sum', 'Tea'], dietaryPreferences: [], allergies: [], creditBalance: 150.0, creditLimit: 400.0, loyaltyPoints: 2580, referralCount: 3, notes: 'Celebrates birthdays here', tags: ['Birthday Month', 'Family'], createdAt: '2018-12-03', status: 'Active' },
  { id: 15, name: 'James Miller', email: 'james@email.com', phone: '+15550115', avatar: 'JM', dateOfBirth: null, anniversary: null, address: '888 Magnolia St', city: 'Brooklyn', zipCode: '11217', segment: 'Lost', totalOrders: 4, totalSpent: 120.0, averageOrderValue: 30.0, lastOrderDate: '2026-05-10', lastVisitDate: '2026-05-10', favoriteItems: [], dietaryPreferences: [], allergies: [], creditBalance: -200.0, creditLimit: 0.0, loyaltyPoints: 120, referralCount: 0, notes: 'Multiple complaints, no payment', tags: [], createdAt: '2023-02-14', status: 'Blacklisted' },
];

const SEED_SEGMENTS: Segment[] = [
  { id: 1, name: 'VIP', type: 'VIP', description: 'High-value loyal customers', criteria: 'totalSpent > 2000', customerCount: 5, totalRevenue: 15470, avgOrderValue: 66.91, color: '#7c3aed', autoAssign: true, rules: [{ field: 'totalSpent', operator: '>', value: 2000 }] },
  { id: 2, name: 'Regular', type: 'Regular', description: 'Consistent repeat customers', criteria: 'totalOrders >= 10 AND totalSpent <= 2000', customerCount: 6, totalRevenue: 5000, avgOrderValue: 44.64, color: '#2563eb', autoAssign: true, rules: [{ field: 'totalOrders', operator: '>=', value: 10 }, { field: 'totalSpent', operator: '<=', value: 2000 }] },
  { id: 3, name: 'New', type: 'New', description: 'First-time or recent customers', criteria: 'createdAt > 30 days ago', customerCount: 2, totalRevenue: 234, avgOrderValue: 46.42, color: '#10b981', autoAssign: true, rules: [{ field: 'totalOrders', operator: '<', value: 5 }] },
  { id: 4, name: 'At Risk', type: 'At Risk', description: 'Declining visit frequency', criteria: 'lastOrderDate < 14 days ago AND totalOrders > 5', customerCount: 2, totalRevenue: 560, avgOrderValue: 40.0, color: '#f59e0b', autoAssign: true, rules: [{ field: 'totalOrders', operator: '>', value: 5 }] },
  { id: 5, name: 'Corporate', type: 'Corporate', description: 'Business clients', criteria: "tags contains 'Corporate'", customerCount: 1, totalRevenue: 4100, avgOrderValue: 66.13, color: '#0891b2', autoAssign: false, rules: [{ field: 'tags', operator: 'contains', value: 'Corporate' }] },
];

const SEED_CREDIT: CreditTransaction[] = [
  { id: 1, customerId: 1, date: '2026-08-08', type: 'Credit Added', amount: 100, balanceAfter: 125, description: 'Loyalty top-up', orderId: null, staffName: 'Priya' },
  { id: 2, customerId: 1, date: '2026-07-30', type: 'Credit Used', amount: -25, balanceAfter: 25, description: 'Applied to order #4821', orderId: 4821, staffName: 'Sam' },
  { id: 3, customerId: 3, date: '2026-08-05', type: 'Credit Used', amount: -45.5, balanceAfter: -45.5, description: 'Udhaar on dine-in', orderId: 4810, staffName: 'Sam' },
  { id: 4, customerId: 4, date: '2026-08-09', type: 'Refund Issued', amount: 78, balanceAfter: 78, description: 'Refund for cancelled order', orderId: 4900, staffName: 'Priya' },
  { id: 5, customerId: 6, date: '2026-08-09', type: 'Credit Added', amount: 25, balanceAfter: 25, description: 'Welcome bonus', orderId: null, staffName: 'Priya' },
  { id: 6, customerId: 9, date: '2026-08-04', type: 'Credit Used', amount: -12, balanceAfter: -12, description: 'Partial udhaar', orderId: 4805, staffName: 'Sam' },
  { id: 7, customerId: 10, date: '2026-08-08', type: 'Credit Added', amount: 150, balanceAfter: 200, description: 'Family loyalty reward', orderId: null, staffName: 'Priya' },
  { id: 8, customerId: 10, date: '2026-08-01', type: 'Payment Received', amount: 50, balanceAfter: 50, description: 'Cash top-up', orderId: null, staffName: 'Aisha' },
  { id: 9, customerId: 12, date: '2026-08-07', type: 'Credit Added', amount: 50, balanceAfter: 50, description: 'Referral reward', orderId: null, staffName: 'Priya' },
  { id: 10, customerId: 14, date: '2026-08-09', type: 'Credit Added', amount: 150, balanceAfter: 150, description: 'Birthday credit', orderId: null, staffName: 'Priya' },
  { id: 11, customerId: 2, date: '2026-08-07', type: 'Payment Received', amount: 200, balanceAfter: 0, description: 'Settled outstanding balance', orderId: null, staffName: 'Aisha' },
  { id: 12, customerId: 2, date: '2026-07-20', type: 'Credit Used', amount: -200, balanceAfter: -200, description: 'Corporate event tab', orderId: 4700, staffName: 'Sam' },
  { id: 13, customerId: 3, date: '2026-07-18', type: 'Adjustment', amount: 10, balanceAfter: 0, description: 'Goodwill adjustment', orderId: null, staffName: 'Manager' },
  { id: 14, customerId: 5, date: '2026-07-15', type: 'Payment Received', amount: 40, balanceAfter: 0, description: 'Cleared balance', orderId: null, staffName: 'Aisha' },
  { id: 15, customerId: 7, date: '2026-08-06', type: 'Adjustment', amount: 0, balanceAfter: 0, description: 'No change - review', orderId: null, staffName: 'Manager' },
  { id: 16, customerId: 8, date: '2026-06-20', type: 'Refund Issued', amount: 30, balanceAfter: 30, description: 'Late delivery refund', orderId: 4500, staffName: 'Priya' },
  { id: 17, customerId: 8, date: '2026-06-25', type: 'Credit Used', amount: -30, balanceAfter: 0, description: 'Applied to next order', orderId: 4510, staffName: 'Sam' },
  { id: 18, customerId: 1, date: '2026-07-10', type: 'Adjustment', amount: 50, balanceAfter: 50, description: 'Complaint compensation', orderId: null, staffName: 'Manager' },
  { id: 19, customerId: 4, date: '2026-07-01', type: 'Credit Added', amount: 60, balanceAfter: 0, description: 'Points converted to credit', orderId: null, staffName: 'Priya' },
  { id: 20, customerId: 15, date: '2026-05-10', type: 'Credit Used', amount: -200, balanceAfter: -200, description: 'Unpaid tab - escalated', orderId: 4200, staffName: 'Sam' },
];

const SEED_FEEDBACK: Feedback[] = [
  { id: 1, customerId: 1, customerName: 'John Doe', orderId: '#4821', date: '2026-08-08', rating: 5, category: 'Food Quality', comment: 'The Margherita was perfect as always. Best in the city!', sentiment: 'Positive', isPublic: true, response: 'Thank you John, see you soon!', respondedBy: 'Priya', respondedAt: '2026-08-08', helpful: 12 },
  { id: 2, customerId: 2, customerName: 'Jane Smith', orderId: '#4815', date: '2026-08-07', rating: 4, category: 'Service', comment: 'Great service but the wait was a little long.', sentiment: 'Positive', isPublic: true, response: null, respondedBy: null, respondedAt: null, helpful: 3 },
  { id: 3, customerId: 3, customerName: 'Mike Johnson', orderId: '#4810', date: '2026-08-05', rating: 2, category: 'Delivery', comment: 'Food arrived cold and 40 minutes late.', sentiment: 'Negative', isPublic: false, response: null, respondedBy: null, respondedAt: null, helpful: 1 },
  { id: 4, customerId: 4, customerName: 'Sarah Lee', orderId: '#4900', date: '2026-08-09', rating: 5, category: 'Overall', comment: 'Wonderful anniversary dinner, staff went above and beyond.', sentiment: 'Positive', isPublic: true, response: 'So happy to be part of your celebration!', respondedBy: 'Sam', respondedAt: '2026-08-09', helpful: 8 },
  { id: 5, customerId: 6, customerName: 'Anna White', orderId: '#4899', date: '2026-08-09', rating: 4, category: 'Ambiance', comment: 'Lovely atmosphere for a first visit.', sentiment: 'Positive', isPublic: true, response: null, respondedBy: null, respondedAt: null, helpful: 2 },
  { id: 6, customerId: 7, customerName: 'Robert Chen', orderId: '#4806', date: '2026-08-06', rating: 3, category: 'Value', comment: 'Decent but a bit pricey for the portion.', sentiment: 'Neutral', isPublic: false, response: null, respondedBy: null, respondedAt: null, helpful: 0 },
  { id: 7, customerId: 9, customerName: 'Alex Turner', orderId: '#4805', date: '2026-08-04', rating: 4, category: 'Food Quality', comment: 'Pizza was great, will order again.', sentiment: 'Positive', isPublic: true, response: null, respondedBy: null, respondedAt: null, helpful: 4 },
  { id: 8, customerId: 10, customerName: 'Nina Patel', orderId: '#4820', date: '2026-08-08', rating: 5, category: 'Service', comment: 'The team remembered our usual order. Amazing!', sentiment: 'Positive', isPublic: true, response: 'You are family to us, Nina!', respondedBy: 'Priya', respondedAt: '2026-08-08', helpful: 15 },
  { id: 9, customerId: 12, customerName: 'Emma Wilson', orderId: '#4816', date: '2026-08-07', rating: 4, category: 'Overall', comment: 'The cheesecake and coffee combo is unbeatable.', sentiment: 'Positive', isPublic: true, response: null, respondedBy: null, respondedAt: null, helpful: 6 },
  { id: 10, customerId: 13, customerName: 'Daniel Kim', orderId: '#4750', date: '2026-07-20', rating: 2, category: 'Service', comment: 'Felt ignored, had to ask twice for water.', sentiment: 'Negative', isPublic: false, response: null, respondedBy: null, respondedAt: null, helpful: 0 },
  { id: 11, customerId: 14, customerName: 'Lisa Wong', orderId: '#4901', date: '2026-08-09', rating: 5, category: 'Food Quality', comment: 'Dim sum was fresh and delicious. Perfect tea pairing.', sentiment: 'Positive', isPublic: true, response: null, respondedBy: null, respondedAt: null, helpful: 9 },
  { id: 12, customerId: 5, customerName: 'Tom Brown', orderId: '#4600', date: '2026-07-15', rating: 1, category: 'Food Quality', comment: 'Steak was overcooked and dry. Very disappointed.', sentiment: 'Negative', isPublic: false, response: null, respondedBy: null, respondedAt: null, helpful: 2 },
];

const SEED_COMPLAINTS: Complaint[] = [
  { id: 1, customerId: 3, customerName: 'Mike Johnson', orderId: '#4810', date: '2026-08-05', category: 'Delivery', priority: 'High', status: 'Open', subject: 'Cold food delivered late', description: 'Order arrived 40 minutes late and completely cold.', assignedTo: 'Priya', resolution: null, resolvedAt: null, compensation: 0, followUpDate: '2026-08-12' },
  { id: 2, customerId: 5, customerName: 'Tom Brown', orderId: '#4600', date: '2026-07-15', category: 'Food Quality', priority: 'Medium', status: 'Resolved', subject: 'Overcooked steak', description: 'Steak was dry and overcooked, sent back once.', assignedTo: 'Sam', resolution: 'Offered replacement and $20 credit.', resolvedAt: '2026-07-16', compensation: 20, followUpDate: null },
  { id: 3, customerId: 13, customerName: 'Daniel Kim', orderId: '#4750', date: '2026-07-20', category: 'Service', priority: 'Medium', status: 'In Progress', subject: 'Slow and inattentive service', description: 'Waited a long time for basic requests.', assignedTo: 'Sam', resolution: null, resolvedAt: null, compensation: 0, followUpDate: '2026-08-10' },
  { id: 4, customerId: 15, customerName: 'James Miller', orderId: '#4200', date: '2026-05-10', category: 'Billing', priority: 'Critical', status: 'Escalated', subject: 'Disputed charge, unpaid tab', description: 'Customer disputes charges and has an unpaid balance.', assignedTo: 'Manager', resolution: null, resolvedAt: null, compensation: 0, followUpDate: '2026-08-15' },
  { id: 5, customerId: 8, customerName: 'Maria Garcia', orderId: '#4500', date: '2026-06-20', category: 'Delivery', priority: 'Low', status: 'Closed', subject: 'Missing side item', description: 'A side of fries was missing from the order.', assignedTo: 'Priya', resolution: 'Refunded item cost as credit.', resolvedAt: '2026-06-21', compensation: 30, followUpDate: null },
  { id: 6, customerId: 2, customerName: 'Jane Smith', orderId: '#4700', date: '2026-07-20', category: 'Billing', priority: 'High', status: 'Resolved', subject: 'Double charged for event', description: 'Corporate event was billed twice.', assignedTo: 'Manager', resolution: 'Reversed duplicate charge.', resolvedAt: '2026-07-21', compensation: 0, followUpDate: null },
  { id: 7, customerId: 7, customerName: 'Robert Chen', orderId: '#4806', date: '2026-08-06', category: 'Hygiene', priority: 'High', status: 'Open', subject: 'Cleanliness concern at table', description: 'Table was not properly cleaned before seating.', assignedTo: null, resolution: null, resolvedAt: null, compensation: 0, followUpDate: '2026-08-11' },
  { id: 8, customerId: 1, customerName: 'John Doe', orderId: '#4700', date: '2026-07-09', category: 'Other', priority: 'Low', status: 'Resolved', subject: 'Reservation mix-up', description: 'Reserved table was given away briefly.', assignedTo: 'Priya', resolution: 'Apologized and issued $50 goodwill credit.', resolvedAt: '2026-07-10', compensation: 50, followUpDate: null },
];

/* ----------------------------- Store & State ------------------------------ */

interface CrmState {
  customers: Customer[];
  segments: Segment[];
  creditTransactions: CreditTransaction[];
  feedback: Feedback[];
  complaints: Complaint[];
}

const STORAGE_KEY = 'bistro_crm_state_v1';

function loadState(): CrmState {
  if (typeof window === 'undefined') {
    return {
      customers: SEED_CUSTOMERS,
      segments: SEED_SEGMENTS,
      creditTransactions: SEED_CREDIT,
      feedback: SEED_FEEDBACK,
      complaints: SEED_COMPLAINTS,
    };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.customers) && parsed.customers.length > 0) {
        const has0316 = parsed.customers.some((c: any) => c.phone && c.phone.includes('03164604708'));
        const customerList = has0316
          ? parsed.customers
          : [
              { id: 100, name: 'Customer (...4708)', email: 'customer4708@email.com', phone: '03164604708', avatar: 'C4', dateOfBirth: null, anniversary: null, address: 'Main Bazar', city: 'Lahore', zipCode: '54000', segment: 'Regular', totalOrders: 5, totalSpent: 2450.0, averageOrderValue: 490.0, lastOrderDate: '2026-08-10', lastVisitDate: '2026-08-10', favoriteItems: ['Zinger Burger', 'Fries'], dietaryPreferences: [], allergies: [], creditBalance: 0.0, creditLimit: 200.0, loyaltyPoints: 245, referralCount: 0, notes: 'Saved customer', tags: [], createdAt: '2026-08-01', status: 'Active' },
              { id: 101, name: 'Customer (...4567)', email: 'customer4567@email.com', phone: '03001234567', avatar: 'C5', dateOfBirth: null, anniversary: null, address: 'Gulberg', city: 'Lahore', zipCode: '54000', segment: 'VIP', totalOrders: 12, totalSpent: 6200.0, averageOrderValue: 516.0, lastOrderDate: '2026-08-09', lastVisitDate: '2026-08-09', favoriteItems: ['Pizza', 'Wings'], dietaryPreferences: [], allergies: [], creditBalance: 0.0, creditLimit: 500.0, loyaltyPoints: 620, referralCount: 1, notes: 'Saved customer', tags: [], createdAt: '2026-07-15', status: 'Active' },
              ...parsed.customers,
            ];
        return {
          customers: customerList,
          segments: Array.isArray(parsed.segments) ? parsed.segments : SEED_SEGMENTS,
          creditTransactions: Array.isArray(parsed.creditTransactions) ? parsed.creditTransactions : SEED_CREDIT,
          feedback: Array.isArray(parsed.feedback) ? parsed.feedback : SEED_FEEDBACK,
          complaints: Array.isArray(parsed.complaints) ? parsed.complaints : SEED_COMPLAINTS,
        };
      }
    }
  } catch (err) {
    console.error('[crm-store] Failed to load from localStorage:', err);
  }
  return {
    customers: SEED_CUSTOMERS,
    segments: SEED_SEGMENTS,
    creditTransactions: SEED_CREDIT,
    feedback: SEED_FEEDBACK,
    complaints: SEED_COMPLAINTS,
  };
}

let state: CrmState = loadState();
const listeners = new Set<() => void>();

function emit() {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error('[crm-store] Failed to save to localStorage:', err);
    }
  }
  listeners.forEach((l) => l());
}

/* --------------------------------- Helpers -------------------------------- */

export function normalizePhone(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw.replace(/[^0-9+]/g, '').trim();
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return 'CU';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function computeSegment(totalSpent: number, totalOrders: number, existingSegment: SegmentType): SegmentType {
  if (existingSegment === 'Corporate' || existingSegment === 'Family' || existingSegment === 'Custom') {
    return existingSegment;
  }
  if (totalSpent >= 2000 || totalOrders >= 30) return 'VIP';
  if (totalOrders >= 5 || totalSpent >= 500) return 'Regular';
  return 'New';
}

/* ----------------------------- Selectors / APIs ---------------------------- */

export function getCustomers(): Customer[] {
  return state.customers;
}

export function getCustomerById(id: number): Customer | undefined {
  return state.customers.find((c) => c.id === id);
}

export function findCustomerByPhone(phone: string): Customer | undefined {
  const norm = normalizePhone(phone);
  if (!norm || norm.length < 3) return undefined;
  return state.customers.find((c) => {
    const cNorm = normalizePhone(c.phone);
    return cNorm === norm || cNorm.endsWith(norm) || norm.endsWith(cNorm);
  });
}

export function searchCustomers(query: string): Customer[] {
  const q = query.trim().toLowerCase();
  if (!q) return state.customers;
  const qNorm = normalizePhone(q);
  const qDigits = q.replace(/\D/g, '');
  return state.customers.filter((c) => {
    const nameMatch = c.name.toLowerCase().includes(q);
    const emailMatch = c.email.toLowerCase().includes(q);
    const cDigits = c.phone.replace(/\D/g, '');
    const phoneMatch =
      (qNorm && normalizePhone(c.phone).includes(qNorm)) ||
      (qDigits.length >= 3 && cDigits.includes(qDigits));
    return nameMatch || emailMatch || phoneMatch;
  });
}

export function getCreditTransactions(): CreditTransaction[] {
  return state.creditTransactions;
}

export function getSegments(): Segment[] {
  return state.segments;
}

export function getFeedback(): Feedback[] {
  return state.feedback;
}

export function getComplaints(): Complaint[] {
  return state.complaints;
}

/* -------------------------------- Mutations ------------------------------- */

export function upsertCustomer(input: Partial<Customer> & { phone: string; name?: string }): Customer {
  const phone = input.phone.trim();
  const existing = findCustomerByPhone(phone);
  const now = new Date().toISOString().split('T')[0];

  if (existing) {
    const updated: Customer = {
      ...existing,
      ...input,
      name: input.name?.trim() || existing.name,
      phone: phone || existing.phone,
      address: input.address !== undefined ? input.address : existing.address,
      avatar: getInitials(input.name || existing.name),
    };
    state.customers = state.customers.map((c) => (c.id === existing.id ? updated : c));
    emit();
    return updated;
  }

  const nextId = state.customers.length > 0 ? Math.max(...state.customers.map((c) => c.id)) + 1 : 1;
  const suffix = phone.length >= 4 ? phone.slice(-4) : phone || String(nextId);
  const displayName = input.name?.trim() || `Customer (...${suffix})`;
  const newCustomer: Customer = {
    id: nextId,
    name: displayName,
    email: input.email || '',
    phone: phone,
    avatar: getInitials(displayName),
    dateOfBirth: input.dateOfBirth || null,
    anniversary: input.anniversary || null,
    address: input.address || '',
    city: input.city || '',
    zipCode: input.zipCode || '',
    segment: input.segment || 'New',
    totalOrders: input.totalOrders || 0,
    totalSpent: input.totalSpent || 0,
    averageOrderValue: input.averageOrderValue || 0,
    lastOrderDate: input.lastOrderDate || now,
    lastVisitDate: input.lastVisitDate || now,
    favoriteItems: input.favoriteItems || [],
    dietaryPreferences: input.dietaryPreferences || [],
    allergies: input.allergies || [],
    creditBalance: input.creditBalance || 0,
    creditLimit: input.creditLimit ?? 200,
    loyaltyPoints: input.loyaltyPoints || 0,
    referralCount: input.referralCount || 0,
    notes: input.notes || 'Created via POS',
    tags: input.tags || [],
    createdAt: now,
    status: input.status || 'Active',
  };

  state.customers = [newCustomer, ...state.customers];
  emit();
  return newCustomer;
}

export function updateCustomer(id: number, patch: Partial<Customer>): Customer | undefined {
  const existing = state.customers.find((c) => c.id === id);
  if (!existing) return undefined;
  const updated: Customer = {
    ...existing,
    ...patch,
    avatar: patch.name ? getInitials(patch.name) : existing.avatar,
  };
  state.customers = state.customers.map((c) => (c.id === id ? updated : c));
  emit();
  return updated;
}

export function deleteCustomer(id: number) {
  state.customers = state.customers.filter((c) => c.id !== id);
  state.creditTransactions = state.creditTransactions.filter((t) => t.customerId !== id);
  emit();
}

export function addCreditTransaction(input: {
  customerId: number;
  type: CreditType;
  amount: number;
  description: string;
  orderId?: number | null;
  staffName?: string;
}): CreditTransaction | undefined {
  const customer = state.customers.find((c) => c.id === input.customerId);
  if (!customer) return undefined;

  const newBalance = +(customer.creditBalance + input.amount).toFixed(2);
  const nextId = state.creditTransactions.length > 0
    ? Math.max(...state.creditTransactions.map((t) => t.id)) + 1
    : 1;

  const txn: CreditTransaction = {
    id: nextId,
    customerId: input.customerId,
    date: new Date().toISOString().split('T')[0],
    type: input.type,
    amount: input.amount,
    balanceAfter: newBalance,
    description: input.description,
    orderId: input.orderId ?? null,
    staffName: input.staffName ?? 'Staff',
  };

  state.creditTransactions = [txn, ...state.creditTransactions];
  state.customers = state.customers.map((c) =>
    c.id === input.customerId ? { ...c, creditBalance: newBalance } : c,
  );
  emit();
  return txn;
}

/**
 * Record a completed order against a customer.
 * - Auto-creates or finds the customer by phone.
 * - Increments totalOrders and totalSpent.
 * - Recalculates averageOrderValue and updates favorite items from real quantities.
 * - Recalculates auto-assigned segment.
 * - If order has credit (udhaar), logs a Credit Used transaction.
 */
export function recordCustomerOrder(order: {
  orderNumber: number;
  phone?: string;
  customerName?: string;
  address?: string;
  total: number;
  credit?: number;
  items: { name: string; quantity: number }[];
  orderType?: string;
  staffName?: string;
}): Customer | undefined {
  const phone = normalizePhone(order.phone);
  if (!phone) return undefined;

  // 1. Find or create customer
  let customer = findCustomerByPhone(phone);
  if (!customer) {
    const suffix = phone.length >= 4 ? phone.slice(-4) : phone;
    const defaultName = (order.customerName && !order.customerName.startsWith('Customer'))
      ? order.customerName.trim()
      : `Customer ...${suffix}`;
    customer = upsertCustomer({
      phone: order.phone || phone,
      name: defaultName,
      address: order.address || undefined,
      notes: `First ordered via POS (${order.orderType || 'till'})`,
    });
  } else if (order.customerName && (!customer.name || customer.name.startsWith('Customer'))) {
    // Enrich previously anonymous customer
    customer = updateCustomer(customer.id, {
      name: order.customerName,
      address: order.address || customer.address,
    })!;
  }

  const today = new Date().toISOString().split('T')[0];
  const newTotalOrders = customer.totalOrders + 1;
  const newTotalSpent = +(customer.totalSpent + (order.total || 0)).toFixed(2);
  const newAov = +(newTotalSpent / newTotalOrders).toFixed(2);

  // Update favorite items with ordered quantities
  const itemCounts = new Map<string, number>();
  customer.favoriteItems.forEach((f) => itemCounts.set(f, 5)); // give existing favorites initial baseline
  order.items.forEach((it) => {
    if (it.name) {
      itemCounts.set(it.name, (itemCounts.get(it.name) ?? 0) + (it.quantity || 1));
    }
  });
  const updatedFavorites = Array.from(itemCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map((e) => e[0]);

  const updatedSegment = computeSegment(newTotalSpent, newTotalOrders, customer.segment);

  // 2. Handle credit (Udhaar)
  const creditOwed = order.credit ?? 0;
  let newCreditBalance = customer.creditBalance;
  if (creditOwed > 0) {
    // Customer owes credit -> negative creditBalance impact
    newCreditBalance = +(customer.creditBalance - creditOwed).toFixed(2);
    const nextTxnId = state.creditTransactions.length > 0
      ? Math.max(...state.creditTransactions.map((t) => t.id)) + 1
      : 1;
    const creditTxn: CreditTransaction = {
      id: nextTxnId,
      customerId: customer.id,
      date: today,
      type: 'Credit Used',
      amount: -creditOwed,
      balanceAfter: newCreditBalance,
      description: `Order #BP-${String(order.orderNumber).padStart(5, '0')} (${order.orderType || 'Order'})`,
      orderId: order.orderNumber,
      staffName: order.staffName || 'Cashier',
    };
    state.creditTransactions = [creditTxn, ...state.creditTransactions];
  }

  const updatedCustomer: Customer = {
    ...customer,
    totalOrders: newTotalOrders,
    totalSpent: newTotalSpent,
    averageOrderValue: newAov,
    lastOrderDate: today,
    lastVisitDate: today,
    favoriteItems: updatedFavorites,
    segment: updatedSegment,
    creditBalance: newCreditBalance,
    loyaltyPoints: customer.loyaltyPoints + Math.floor(order.total),
  };

  state.customers = state.customers.map((c) => (c.id === customer!.id ? updatedCustomer : c));
  emit();
  return updatedCustomer;
}

/**
 * Reverse an order from a customer's record (e.g. on order cancellation or reversal).
 */
export function reverseCustomerOrder(order: {
  orderNumber: number;
  phone?: string;
  total: number;
  credit?: number;
  staffName?: string;
}): Customer | undefined {
  const phone = normalizePhone(order.phone);
  if (!phone) return undefined;

  const customer = findCustomerByPhone(phone);
  if (!customer) return undefined;

  const newTotalOrders = Math.max(0, customer.totalOrders - 1);
  const newTotalSpent = Math.max(0, +(customer.totalSpent - (order.total || 0)).toFixed(2));
  const newAov = newTotalOrders > 0 ? +(newTotalSpent / newTotalOrders).toFixed(2) : 0;

  let newCreditBalance = customer.creditBalance;
  const creditOwed = order.credit ?? 0;
  if (creditOwed > 0) {
    newCreditBalance = +(customer.creditBalance + creditOwed).toFixed(2);
    const nextTxnId = state.creditTransactions.length > 0
      ? Math.max(...state.creditTransactions.map((t) => t.id)) + 1
      : 1;
    const creditTxn: CreditTransaction = {
      id: nextTxnId,
      customerId: customer.id,
      date: new Date().toISOString().split('T')[0],
      type: 'Refund Issued',
      amount: creditOwed,
      balanceAfter: newCreditBalance,
      description: `Reversal of Order #BP-${String(order.orderNumber).padStart(5, '0')}`,
      orderId: order.orderNumber,
      staffName: order.staffName || 'Cashier',
    };
    state.creditTransactions = [creditTxn, ...state.creditTransactions];
  }

  const updatedSegment = computeSegment(newTotalSpent, newTotalOrders, customer.segment);

  const updatedCustomer: Customer = {
    ...customer,
    totalOrders: newTotalOrders,
    totalSpent: newTotalSpent,
    averageOrderValue: newAov,
    segment: updatedSegment,
    creditBalance: newCreditBalance,
    loyaltyPoints: Math.max(0, customer.loyaltyPoints - Math.floor(order.total)),
  };

  state.customers = state.customers.map((c) => (c.id === customer.id ? updatedCustomer : c));
  emit();
  return updatedCustomer;
}

export function setFeedbackList(updater: (prev: Feedback[]) => Feedback[]) {
  state.feedback = updater(state.feedback);
  emit();
}

export function setComplaintsList(updater: (prev: Complaint[]) => Complaint[]) {
  state.complaints = updater(state.complaints);
  emit();
}

export function setSegmentsList(updater: (prev: Segment[]) => Segment[]) {
  state.segments = updater(state.segments);
  emit();
}

/* -------------------------------- React Hooks ----------------------------- */

export function useCustomers(): Customer[] {
  const [customers, set] = useState<Customer[]>(state.customers);
  useEffect(() => {
    set(state.customers);
    const l = () => set([...state.customers]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return customers;
}

export function useCustomer(id: number | null): Customer | undefined {
  const [customer, set] = useState<Customer | undefined>(() =>
    id != null ? state.customers.find((c) => c.id === id) : undefined,
  );
  useEffect(() => {
    set(id != null ? state.customers.find((c) => c.id === id) : undefined);
    const l = () => {
      set(id != null ? state.customers.find((c) => c.id === id) : undefined);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, [id]);
  return customer;
}

export function useCreditTransactions(): CreditTransaction[] {
  const [txns, set] = useState<CreditTransaction[]>(state.creditTransactions);
  useEffect(() => {
    set(state.creditTransactions);
    const l = () => set([...state.creditTransactions]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return txns;
}

export function useSegments(): Segment[] {
  const [segments, set] = useState<Segment[]>(state.segments);
  useEffect(() => {
    set(state.segments);
    const l = () => set([...state.segments]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return segments;
}

export function useFeedback(): Feedback[] {
  const [feedback, set] = useState<Feedback[]>(state.feedback);
  useEffect(() => {
    set(state.feedback);
    const l = () => set([...state.feedback]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return feedback;
}

export function useComplaints(): Complaint[] {
  const [complaints, set] = useState<Complaint[]>(state.complaints);
  useEffect(() => {
    set(state.complaints);
    const l = () => set([...state.complaints]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return complaints;
}
