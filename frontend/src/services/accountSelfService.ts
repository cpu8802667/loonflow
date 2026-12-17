import api from './api';
export interface AccountOptions { allowRegistration: boolean; emailReady: boolean; }
export async function getAccountOptions() { return (await api.get('/api/v1.0/accounts/public/options', { params: { domain: window.location.hostname } })).data; }
export async function getRegistrationPolicy() { return (await api.get('/api/v1.0/accounts/registration_policy')).data; }
export async function getSMTPSettings() { return (await api.get('/api/v1.0/accounts/smtp_settings')).data; }
export async function setSMTPSettings(smtp: Record<string, any>) { return (await api.patch('/api/v1.0/accounts/smtp_settings', { smtp })).data; }
export async function setRegistrationPolicy(allowRegistration: boolean, smtp?: Record<string, any>) { return (await api.patch('/api/v1.0/accounts/registration_policy', { allowRegistration, ...(smtp ? { smtp } : {}) })).data; }
export async function requestAccountCode(email: string, purpose: string) { return (await api.post('/api/v1.0/accounts/public/code', { email, purpose, domain: window.location.hostname })).data; }
export async function completeAccountAction(mode: string, data: { email: string; code: string; password: string; name: string }) { return (await api.post(`/api/v1.0/accounts/public/${mode}`, { ...data, domain: window.location.hostname })).data; }
