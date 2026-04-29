// ==UserScript==
// @name         网盘直链IDM下载助手 V2
// @namespace    https://github.com/
// @version      2.0.0
// @description  智能劫持百度网盘、夸克网盘下载API响应，实时获取直链并自动唤醒IDM扩展下载
// @author       Your Name
// @match        *://pan.baidu.com/*
// @match        *://pan.quark.cn/*
// @match        *://drive.quark.cn/*
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_notification
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @run-at       document-start
// @connect      *
// ==/UserScript==

(function() {
    'use strict';

    const CONFIG = {
        debug: true,
        autoTrigger: GM_getValue('autoTrigger', true),
        idmDelay: 500,
        userAgents: {
            baidu: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            quark: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
    };

    const UTILS = {
        log: function(...args) {
            if (CONFIG.debug) {
                console.log('[网盘IDM助手]', ...args);
            }
        },
        error: function(...args) {
            console.error('[网盘IDM助手]', ...args);
            GM_notification({
                title: '网盘IDM助手',
                text: args.join(' '),
                timeout: 5000
            });
        },
        sleep: function(ms) {
            return new Promise(resolve => setTimeout(resolve, ms));
        },
        getCookies: function() {
            return document.cookie;
        },
        formatFileSize: function(bytes) {
            if (!bytes) return '未知';
            const k = 1024;
            const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
            const i = Math.floor(Math.log(bytes) / Math.log(k));
            return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
        },
        extractFileName: function(url, defaultName) {
            try {
                const urlObj = new URL(url);
                const pathname = urlObj.pathname;
                const segments = pathname.split('/');
                
                for (let i = segments.length - 1; i >= 0; i--) {
                    const segment = segments[i];
                    if (segment && segment.includes('.') && segment.length > 3) {
                        try {
                            const decoded = decodeURIComponent(segment);
                            if (decoded && !decoded.includes('/') && decoded.length < 200) {
                                return decoded;
                            }
                        } catch (e) {
                            return segment;
                        }
                    }
                }
                
                const fileName = urlObj.searchParams.get('filename') || 
                                urlObj.searchParams.get('fname') ||
                                urlObj.searchParams.get('name');
                
                if (fileName) {
                    return decodeURIComponent(fileName);
                }
                
                return defaultName || '未知文件';
            } catch (e) {
                return defaultName || '未知文件';
            }
        }
    };

    const IDM_TRIGGER = {
        triggeredUrls: new Set(),
        
        triggerIdmExtension: async function(url, fileName, referer, cookies, userAgent) {
            if (this.triggeredUrls.has(url)) {
                UTILS.log('URL已触发过，跳过:', url.substring(0, 50));
                return false;
            }
            this.triggeredUrls.add(url);
            
            UTILS.log('开始触发IDM下载:', {
                fileName: fileName,
                url: url.substring(0, 80)
            });
            
            GM_notification({
                title: '网盘IDM助手',
                text: `检测到下载: ${fileName}\n正在触发IDM...`,
                timeout: 3000
            });
            
            await UTILS.sleep(CONFIG.idmDelay);
            
            const result = await this.tryAllMethods(url, fileName, referer, cookies, userAgent);
            
            if (result) {
                GM_notification({
                    title: '网盘IDM助手',
                    text: `下载任务已触发: ${fileName}\n请检查IDM下载窗口`,
                    timeout: 5000
                });
                UTILS.log('IDM触发成功:', fileName);
            } else {
                GM_notification({
                    title: '网盘IDM助手',
                    text: `触发失败: ${fileName}\n请检查IDM是否安装并启用`,
                    timeout: 5000
                });
                UTILS.error('所有触发方式都失败');
            }
            
            return result;
        },
        
        tryAllMethods: async function(url, fileName, referer, cookies, userAgent) {
            const methods = [
                { name: 'IDM扩展拦截', method: () => this.triggerByExtension(url, fileName, referer) },
                { name: '模拟点击下载', method: () => this.triggerByClick(url, fileName) },
                { name: 'iframe加载', method: () => this.triggerByIframe(url, referer) },
                { name: '新窗口打开', method: () => this.triggerByWindow(url) }
            ];
            
            for (const { name, method } of methods) {
                try {
                    UTILS.log(`尝试触发方式: ${name}`);
                    const result = await method();
                    if (result) {
                        UTILS.log(`触发方式成功: ${name}`);
                        return true;
                    }
                } catch (e) {
                    UTILS.log(`触发方式失败: ${name}`, e);
                }
            }
            
            return false;
        },
        
        triggerByExtension: function(url, fileName, referer) {
            return new Promise((resolve) => {
                try {
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = fileName || 'download';
                    link.style.display = 'none';
                    link.rel = 'noopener noreferrer';
                    
                    if (referer) {
                        const refererMeta = document.createElement('meta');
                        refererMeta.name = 'referrer';
                        refererMeta.content = 'origin-when-cross-origin';
                        document.head.appendChild(refererMeta);
                    }
                    
                    document.body.appendChild(link);
                    
                    const clickEvent = new MouseEvent('click', {
                        view: window,
                        bubbles: true,
                        cancelable: true,
                        ctrlKey: true,
                        altKey: true
                    });
                    
                    link.dispatchEvent(clickEvent);
                    
                    setTimeout(() => {
                        if (link.parentNode) {
                            link.parentNode.removeChild(link);
                        }
                        resolve(true);
                    }, 500);
                    
                } catch (e) {
                    UTILS.log('triggerByExtension失败:', e);
                    resolve(false);
                }
            });
        },
        
        triggerByClick: function(url, fileName) {
            return new Promise((resolve) => {
                try {
                    const link = document.createElement('a');
                    link.href = url;
                    if (fileName) {
                        link.download = fileName;
                    }
                    link.style.display = 'none';
                    link.target = '_blank';
                    
                    document.body.appendChild(link);
                    
                    setTimeout(() => {
                        link.click();
                        setTimeout(() => {
                            if (link.parentNode) {
                                link.parentNode.removeChild(link);
                            }
                            resolve(true);
                        }, 200);
                    }, 100);
                    
                } catch (e) {
                    UTILS.log('triggerByClick失败:', e);
                    resolve(false);
                }
            });
        },
        
        triggerByIframe: function(url, referer) {
            return new Promise((resolve) => {
                try {
                    const iframe = document.createElement('iframe');
                    iframe.style.display = 'none';
                    iframe.style.width = '0';
                    iframe.style.height = '0';
                    iframe.style.border = 'none';
                    
                    iframe.sandbox = 'allow-same-origin allow-scripts allow-popups allow-forms';
                    
                    document.body.appendChild(iframe);
                    
                    iframe.src = url;
                    
                    setTimeout(() => {
                        if (iframe.parentNode) {
                            iframe.parentNode.removeChild(iframe);
                        }
                        resolve(true);
                    }, 1000);
                    
                } catch (e) {
                    UTILS.log('triggerByIframe失败:', e);
                    resolve(false);
                }
            });
        },
        
        triggerByWindow: function(url) {
            return new Promise((resolve) => {
                try {
                    const win = window.open(url, '_blank', 'width=1,height=1,left=-10000,top=-10000');
                    
                    if (win) {
                        setTimeout(() => {
                            try {
                                win.close();
                            } catch (e) {
                                
                            }
                            resolve(true);
                        }, 500);
                    } else {
                        resolve(false);
                    }
                    
                } catch (e) {
                    UTILS.log('triggerByWindow失败:', e);
                    resolve(false);
                }
            });
        }
    };

    const NETWORK_INTERCEPTOR = {
        init: function() {
            UTILS.log('初始化网络请求拦截器...');
            
            this.interceptXHR();
            this.interceptFetch();
            this.interceptBeacon();
            
            UTILS.log('网络请求拦截器初始化完成');
        },
        
        interceptXHR: function() {
            const self = this;
            const originalXHR = unsafeWindow.XMLHttpRequest;
            
            function PatchedXHR() {
                const xhr = new originalXHR();
                let requestUrl = null;
                let requestMethod = null;
                let requestBody = null;
                
                const originalOpen = xhr.open;
                xhr.open = function(method, url) {
                    requestMethod = method;
                    requestUrl = url;
                    UTILS.log('XHR请求:', method, url.substring(0, 80));
                    return originalOpen.apply(this, arguments);
                };
                
                const originalSend = xhr.send;
                xhr.send = function(data) {
                    requestBody = data;
                    self.beforeRequest('XHR', requestMethod, requestUrl, requestBody);
                    return originalSend.apply(this, arguments);
                };
                
                xhr.addEventListener('load', function() {
                    self.afterRequest('XHR', requestMethod, requestUrl, requestBody, this);
                });
                
                xhr.addEventListener('error', function() {
                    UTILS.log('XHR请求错误:', requestUrl);
                });
                
                return xhr;
            }
            
            PatchedXHR.prototype = originalXHR.prototype;
            unsafeWindow.XMLHttpRequest = PatchedXHR;
            
            UTILS.log('XHR拦截已启用');
        },
        
        interceptFetch: function() {
            const self = this;
            const originalFetch = unsafeWindow.fetch;
            
            unsafeWindow.fetch = async function(input, init) {
                let url = null;
                let method = 'GET';
                let body = null;
                
                if (typeof input === 'string') {
                    url = input;
                } else if (input && input.url) {
                    url = input.url;
                } else if (input instanceof URL) {
                    url = input.toString();
                }
                
                if (init) {
                    method = init.method || 'GET';
                    body = init.body;
                }
                
                UTILS.log('Fetch请求:', method, url?.substring(0, 80));
                self.beforeRequest('Fetch', method, url, body);
                
                try {
                    const response = await originalFetch.apply(this, arguments);
                    
                    if (response && response.clone) {
                        try {
                            const clonedResponse = response.clone();
                            const text = await clonedResponse.text();
                            self.afterRequest('Fetch', method, url, body, { responseText: text, url: url });
                        } catch (e) {
                            UTILS.log('解析Fetch响应失败:', e);
                        }
                    }
                    
                    return response;
                } catch (error) {
                    UTILS.log('Fetch请求错误:', url, error);
                    throw error;
                }
            };
            
            UTILS.log('Fetch拦截已启用');
        },
        
        interceptBeacon: function() {
            const self = this;
            const originalBeacon = unsafeWindow.navigator.sendBeacon;
            
            if (originalBeacon) {
                unsafeWindow.navigator.sendBeacon = function(url, data) {
                    UTILS.log('Beacon请求:', url.substring(0, 80));
                    self.beforeRequest('Beacon', 'POST', url, data);
                    return originalBeacon.apply(this, arguments);
                };
                UTILS.log('Beacon拦截已启用');
            }
        },
        
        beforeRequest: function(type, method, url, body) {
            if (!url) return;
            
            const urlLower = url.toLowerCase();
            
            if (this.isDownloadUrl(urlLower)) {
                UTILS.log(`检测到下载URL (${type}):`, url.substring(0, 100));
                
                const fileName = UTILS.extractFileName(url);
                const referer = window.location.href;
                const cookies = UTILS.getCookies();
                
                if (CONFIG.autoTrigger) {
                    IDM_TRIGGER.triggerIdmExtension(url, fileName, referer, cookies, CONFIG.userAgents.default);
                }
            }
        },
        
        afterRequest: function(type, method, url, body, xhr) {
            if (!url) return;
            
            try {
                const urlLower = url.toLowerCase();
                
                this.checkForDownloadLinks(url, xhr);
                
                if (this.isDownloadApi(urlLower)) {
                    UTILS.log(`检测到下载API响应 (${type}):`, url.substring(0, 100));
                    
                    let responseText = null;
                    
                    if (xhr.responseText) {
                        responseText = xhr.responseText;
                    } else if (xhr.response) {
                        try {
                            responseText = typeof xhr.response === 'string' ? xhr.response : JSON.stringify(xhr.response);
                        } catch (e) {
                            
                        }
                    }
                    
                    if (responseText) {
                        this.parseDownloadResponse(responseText, url);
                    }
                }
            } catch (e) {
                UTILS.log('afterRequest处理失败:', e);
            }
        },
        
        isDownloadUrl: function(urlLower) {
            const downloadIndicators = [
                'qdall01.baidupcs.com',
                'qdall02.baidupcs.com',
                'qdall.baidupcs.com',
                'd.pcs.baidu.com',
                'www.pcs.baidu.com',
                'pcs.baidu.com',
                'baidupcs.com',
                'nj02all.baidupcs.com',
                'bjbgp01.baidupcs.com',
                'bjbgp02.baidupcs.com',
                '58.215.144.',
                '180.97.72.',
                '119.188.138.',
                'quark.cn',
                'aliyuncs.com',
                'qiniucdn.com',
                'jd.com',
                'huaweicloud.com',
                '.mp4',
                '.mkv',
                '.avi',
                '.mov',
                '.rmvb',
                '.zip',
                '.rar',
                '.7z',
                '.tar',
                '.gz',
                '.iso',
                '.exe',
                '.apk',
                '.msi',
                '.dmg',
                '.pdf',
                '.doc',
                '.docx',
                '.xls',
                '.xlsx',
                '.ppt',
                '.pptx',
                'download',
                'getfile',
                'get_file',
                'file/download',
                'download/file'
            ];
            
            for (const indicator of downloadIndicators) {
                if (urlLower.includes(indicator)) {
                    return true;
                }
            }
            
            return false;
        },
        
        isDownloadApi: function(urlLower) {
            const apiIndicators = [
                '/api/sharedownload',
                '/api/filemetas',
                '/api/download',
                '/rest/2.0/xpan/multimedia',
                '/rest/2.0/xpan/file',
                '/share/download',
                '/file/download',
                '/api/download_link',
                '/api/getdownloadurl',
                '/clouddrive/file/download',
                '/clouddrive/v1/file/download',
                '/drive/v1/file/download',
                'method=filemetas',
                'method=download',
                'dlink=1',
                'download=1'
            ];
            
            for (const indicator of apiIndicators) {
                if (urlLower.includes(indicator)) {
                    return true;
                }
            }
            
            return false;
        },
        
        checkForDownloadLinks: function(url, xhr) {
            if (!xhr || !xhr.responseText) return;
            
            const responseText = xhr.responseText;
            
            const urlRegex = /(https?:\/\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)/gi;
            let match;
            
            while ((match = urlRegex.exec(responseText)) !== null) {
                const foundUrl = match[1];
                if (this.isDownloadUrl(foundUrl.toLowerCase()) && !foundUrl.includes('baidu.com')) {
                    UTILS.log('从响应中发现下载链接:', foundUrl.substring(0, 100));
                    
                    const fileName = UTILS.extractFileName(foundUrl);
                    const referer = window.location.href;
                    const cookies = UTILS.getCookies();
                    
                    if (CONFIG.autoTrigger) {
                        IDM_TRIGGER.triggerIdmExtension(foundUrl, fileName, referer, cookies, CONFIG.userAgents.default);
                    }
                }
            }
        },
        
        parseDownloadResponse: function(responseText, requestUrl) {
            try {
                UTILS.log('解析下载API响应...');
                
                const json = JSON.parse(responseText);
                
                this.extractDownloadLinks(json, requestUrl);
                
            } catch (e) {
                UTILS.log('响应不是JSON格式，尝试提取链接...');
                
                this.extractLinksFromText(responseText, requestUrl);
            }
        },
        
        extractDownloadLinks: function(obj, requestUrl, foundLinks = []) {
            if (!obj) return;
            
            if (typeof obj === 'string') {
                if (this.isDownloadUrl(obj.toLowerCase()) && !foundLinks.includes(obj)) {
                    foundLinks.push(obj);
                    
                    const fileName = UTILS.extractFileName(obj);
                    const referer = window.location.href;
                    const cookies = UTILS.getCookies();
                    
                    UTILS.log('发现下载链接:', obj.substring(0, 80));
                    
                    if (CONFIG.autoTrigger) {
                        IDM_TRIGGER.triggerIdmExtension(obj, fileName, referer, cookies, CONFIG.userAgents.default);
                    }
                }
                return;
            }
            
            if (Array.isArray(obj)) {
                for (const item of obj) {
                    this.extractDownloadLinks(item, requestUrl, foundLinks);
                }
                return;
            }
            
            if (typeof obj === 'object') {
                for (const key in obj) {
                    const value = obj[key];
                    const keyLower = key.toLowerCase();
                    
                    if (keyLower === 'dlink' || 
                        keyLower === 'download_url' || 
                        keyLower === 'downloadurl' ||
                        keyLower === 'direct_url' ||
                        keyLower === 'directurl' ||
                        keyLower === 'url' ||
                        keyLower === 'link' ||
                        keyLower === 'download_link') {
                        
                        if (typeof value === 'string' && this.isDownloadUrl(value.toLowerCase()) && !foundLinks.includes(value)) {
                            let fileName = null;
                            
                            if (obj.file_name || obj.filename || obj.name || obj.server_filename) {
                                fileName = obj.file_name || obj.filename || obj.name || obj.server_filename;
                            }
                            
                            if (!fileName && obj.list && obj.list[0]) {
                                fileName = obj.list[0].server_filename || obj.list[0].file_name || obj.list[0].name;
                            }
                            
                            if (!fileName) {
                                fileName = UTILS.extractFileName(value);
                            }
                            
                            foundLinks.push(value);
                            
                            const referer = window.location.href;
                            const cookies = UTILS.getCookies();
                            
                            UTILS.log('发现下载链接 (dlink/url):', value.substring(0, 80));
                            
                            if (CONFIG.autoTrigger) {
                                IDM_TRIGGER.triggerIdmExtension(value, fileName, referer, cookies, CONFIG.userAgents.default);
                            }
                        }
                    }
                    
                    if (keyLower === 'list' || keyLower === 'data' || keyLower === 'result' || keyLower === 'info') {
                        this.extractDownloadLinks(value, requestUrl, foundLinks);
                    } else {
                        this.extractDownloadLinks(value, requestUrl, foundLinks);
                    }
                }
            }
        },
        
        extractLinksFromText: function(text, requestUrl) {
            const urlRegex = /(https?:\/\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)/gi;
            let match;
            const foundLinks = [];
            
            while ((match = urlRegex.exec(text)) !== null) {
                const url = match[1];
                if (this.isDownloadUrl(url.toLowerCase()) && !foundLinks.includes(url)) {
                    foundLinks.push(url);
                    
                    const fileName = UTILS.extractFileName(url);
                    const referer = window.location.href;
                    const cookies = UTILS.getCookies();
                    
                    UTILS.log('从文本中发现下载链接:', url.substring(0, 80));
                    
                    if (CONFIG.autoTrigger) {
                        IDM_TRIGGER.triggerIdmExtension(url, fileName, referer, cookies, CONFIG.userAgents.default);
                    }
                }
            }
        }
    };

    const UI_MANAGER = {
        init: function() {
            UTILS.log('初始化UI管理器...');
            
            this.addMenuCommands();
            this.addPageButton();
            this.watchPageChanges();
            
            UTILS.log('UI管理器初始化完成');
        },
        
        addMenuCommands: function() {
            GM_registerMenuCommand('🔄 开启/关闭自动触发', function() {
                const current = GM_getValue('autoTrigger', true);
                const newValue = !current;
                GM_setValue('autoTrigger', newValue);
                CONFIG.autoTrigger = newValue;
                
                GM_notification({
                    title: '网盘IDM助手',
                    text: `自动触发已${newValue ? '✅ 开启' : '❌ 关闭'}`,
                    timeout: 3000
                });
            });
            
            GM_registerMenuCommand('📋 显示调试信息', function() {
                const info = {
                    平台: window.location.hostname,
                    URL: window.location.href,
                    自动触发: CONFIG.autoTrigger ? '开启' : '关闭',
                    已触发链接数: IDM_TRIGGER.triggeredUrls.size
                };
                
                console.log('========== 网盘IDM助手调试信息 ==========');
                console.log(JSON.stringify(info, null, 2));
                console.log('==========================================');
                
                GM_notification({
                    title: '网盘IDM助手',
                    text: '调试信息已输出到控制台 (F12)',
                    timeout: 3000
                });
            });
            
            GM_registerMenuCommand('🔗 复制当前页面Cookie', function() {
                const cookies = document.cookie;
                navigator.clipboard.writeText(cookies).then(() => {
                    GM_notification({
                        title: '网盘IDM助手',
                        text: 'Cookie已复制到剪贴板',
                        timeout: 3000
                    });
                }).catch(() => {
                    UTILS.log('Cookie:', cookies);
                    GM_notification({
                        title: '网盘IDM助手',
                        text: '请查看控制台获取Cookie',
                        timeout: 3000
                    });
                });
            });
            
            UTILS.log('菜单命令已添加');
        },
        
        addPageButton: function() {
            if (document.getElementById('idm-helper-float-btn')) return;
            
            const floatBtn = document.createElement('div');
            floatBtn.id = 'idm-helper-float-btn';
            floatBtn.innerHTML = '🚀 IDM助手';
            floatBtn.title = '网盘IDM下载助手 - 点击显示/隐藏面板';
            floatBtn.style.cssText = `
                position: fixed;
                top: 100px;
                right: 20px;
                z-index: 999999;
                background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                color: white;
                padding: 12px 20px;
                border-radius: 25px;
                font-size: 14px;
                font-weight: bold;
                cursor: pointer;
                box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
                transition: all 0.3s ease;
                user-select: none;
            `;
            
            floatBtn.onmouseover = function() {
                this.style.transform = 'scale(1.05)';
                this.style.boxShadow = '0 6px 20px rgba(102, 126, 234, 0.6)';
            };
            
            floatBtn.onmouseout = function() {
                this.style.transform = 'scale(1)';
                this.style.boxShadow = '0 4px 15px rgba(102, 126, 234, 0.4)';
            };
            
            floatBtn.onclick = function() {
                UI_MANAGER.togglePanel();
            };
            
            document.body.appendChild(floatBtn);
            
            this.createPanel();
            
            UTILS.log('浮动按钮已添加');
        },
        
        createPanel: function() {
            if (document.getElementById('idm-helper-panel')) return;
            
            const panel = document.createElement('div');
            panel.id = 'idm-helper-panel';
            panel.style.cssText = `
                position: fixed;
                top: 150px;
                right: 20px;
                z-index: 999998;
                background: white;
                border-radius: 12px;
                box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2);
                padding: 20px;
                width: 320px;
                display: none;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            `;
            
            panel.innerHTML = `
                <div style="margin-bottom: 15px; padding-bottom: 15px; border-bottom: 1px solid #eee;">
                    <h3 style="margin: 0; color: #333; font-size: 16px;">🚀 网盘IDM下载助手</h3>
                    <p style="margin: 5px 0 0; color: #666; font-size: 12px;">自动劫持下载链接并触发IDM</p>
                </div>
                
                <div style="margin-bottom: 15px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                        <span style="color: #333; font-size: 13px;">自动触发IDM</span>
                        <label class="idm-toggle">
                            <input type="checkbox" id="idm-auto-toggle" ${CONFIG.autoTrigger ? 'checked' : ''}>
                            <span class="idm-toggle-slider"></span>
                        </label>
                    </div>
                    <div style="color: #888; font-size: 11px; line-height: 1.4;">
                        开启后，脚本会自动劫持下载API响应中的链接并触发IDM下载
                    </div>
                </div>
                
                <div style="margin-bottom: 15px; padding: 12px; background: #f8f9fa; border-radius: 8px;">
                    <div style="color: #666; font-size: 12px; margin-bottom: 5px;">📊 运行状态</div>
                    <div style="color: #333; font-size: 13px;">
                        <div>平台: <span id="idm-platform">${window.location.hostname}</span></div>
                        <div>已触发链接: <span id="idm-trigger-count">${IDM_TRIGGER.triggeredUrls.size}</span></div>
                        <div>状态: <span style="color: #28a745;">运行中</span></div>
                    </div>
                </div>
                
                <div style="margin-bottom: 15px;">
                    <div style="color: #666; font-size: 12px; margin-bottom: 8px;">📋 使用说明</div>
                    <div style="color: #555; font-size: 11px; line-height: 1.6;">
                        1. 正常点击网盘的"下载"按钮<br>
                        2. 脚本会自动劫持下载链接<br>
                        3. IDM会自动弹出下载窗口<br>
                        4. 如未触发，请检查IDM扩展是否启用
                    </div>
                </div>
                
                <div style="margin-bottom: 0; padding-top: 15px; border-top: 1px solid #eee;">
                    <div style="color: #888; font-size: 10px; text-align: center;">
                        V2.0.0 | 网络请求劫持模式
                    </div>
                </div>
            `;
            
            document.body.appendChild(panel);
            
            GM_addStyle(`
                .idm-toggle {
                    position: relative;
                    display: inline-block;
                    width: 48px;
                    height: 24px;
                }
                .idm-toggle input {
                    opacity: 0;
                    width: 0;
                    height: 0;
                }
                .idm-toggle-slider {
                    position: absolute;
                    cursor: pointer;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background-color: #ccc;
                    transition: .4s;
                    border-radius: 24px;
                }
                .idm-toggle-slider:before {
                    position: absolute;
                    content: "";
                    height: 18px;
                    width: 18px;
                    left: 3px;
                    bottom: 3px;
                    background-color: white;
                    transition: .4s;
                    border-radius: 50%;
                }
                .idm-toggle input:checked + .idm-toggle-slider {
                    background-color: #667eea;
                }
                .idm-toggle input:checked + .idm-toggle-slider:before {
                    transform: translateX(24px);
                }
            `);
            
            const toggle = document.getElementById('idm-auto-toggle');
            if (toggle) {
                toggle.addEventListener('change', function() {
                    const newValue = this.checked;
                    GM_setValue('autoTrigger', newValue);
                    CONFIG.autoTrigger = newValue;
                    
                    GM_notification({
                        title: '网盘IDM助手',
                        text: `自动触发已${newValue ? '开启' : '关闭'}`,
                        timeout: 2000
                    });
                });
            }
            
            UTILS.log('控制面板已创建');
        },
        
        togglePanel: function() {
            const panel = document.getElementById('idm-helper-panel');
            if (!panel) return;
            
            const countEl = document.getElementById('idm-trigger-count');
            if (countEl) {
                countEl.textContent = IDM_TRIGGER.triggeredUrls.size;
            }
            
            if (panel.style.display === 'none' || !panel.style.display) {
                panel.style.display = 'block';
                panel.style.animation = 'idm-slideIn 0.3s ease';
            } else {
                panel.style.display = 'none';
            }
        },
        
        watchPageChanges: function() {
            const self = this;
            let lastUrl = window.location.href;
            
            const observer = new MutationObserver(function(mutations) {
                if (window.location.href !== lastUrl) {
                    lastUrl = window.location.href;
                    UTILS.log('页面URL变化:', lastUrl);
                    
                    const platformEl = document.getElementById('idm-platform');
                    if (platformEl) {
                        platformEl.textContent = window.location.hostname;
                    }
                }
                
                if (!document.getElementById('idm-helper-float-btn')) {
                    self.addPageButton();
                }
            });
            
            observer.observe(document.body, {
                childList: true,
                subtree: true
            });
            
            UTILS.log('页面变化监听已启动');
        }
    };

    function init() {
        UTILS.log('========================================');
        UTILS.log('网盘IDM下载助手 V2 启动...');
        UTILS.log('当前URL:', window.location.href);
        UTILS.log('========================================');
        
        NETWORK_INTERCEPTOR.init();
        
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function() {
                UI_MANAGER.init();
            });
        } else {
            UI_MANAGER.init();
        }
        
        UTILS.log('脚本初始化完成，准备就绪！');
        UTILS.log('提示：请正常点击网盘的下载按钮，脚本会自动劫持链接并触发IDM');
    }
    
    GM_addStyle(`
        @keyframes idm-slideIn {
            from {
                opacity: 0;
                transform: translateX(20px);
            }
            to {
                opacity: 1;
                transform: translateX(0);
            }
        }
    `);
    
    init();

})();
