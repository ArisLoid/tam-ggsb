// ==UserScript==
// @name         网盘直链IDM下载助手
// @namespace    https://github.com/
// @version      2.0.0
// @description  智能识别百度网盘、夸克网盘下载界面的API直连，通过实时劫持网络请求获取真实下载链接，自动触发IDM下载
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
// @grant        GM_setClipboard
// @grant        unsafeWindow
// @run-at       document-start
// @connect      *
// ==/UserScript==

(function() {
    'use strict';

    const CONFIG = {
        debug: true,
        autoTrigger: true,
        idmDelay: 500,
        maxRetries: 3,
        userAgents: {
            baidu: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 netdisk;P2SP;3.0.20.73',
            quark: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            default: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
    };

    const UTILS = {
        log: function(...args) {
            if (CONFIG.debug) {
                console.log('%c[网盘直链IDM助手]', 'color: #4CAF50; font-weight: bold;', ...args);
            }
        },
        error: function(...args) {
            console.error('%c[网盘直链IDM助手]', 'color: #f44336; font-weight: bold;', ...args);
            try {
                GM_notification({
                    title: '网盘直链IDM助手',
                    text: args.join(' '),
                    timeout: 5000
                });
            } catch (e) {
                console.error('通知失败:', e);
            }
        },
        info: function(...args) {
            if (CONFIG.debug) {
                console.log('%c[网盘直链IDM助手]', 'color: #2196F3; font-weight: bold;', ...args);
            }
        },
        sleep: function(ms) {
            return new Promise(resolve => setTimeout(resolve, ms));
        },
        getCookies: function() {
            try {
                return document.cookie;
            } catch (e) {
                return '';
            }
        },
        getQueryParam: function(name, url) {
            url = url || window.location.href;
            const regex = new RegExp('[?&]' + name + '=([^&#]*)');
            const results = regex.exec(url);
            return results === null ? null : decodeURIComponent(results[1].replace(/\+/g, ' '));
        },
        formatFileSize: function(bytes) {
            if (!bytes || bytes === 0) return '0 Bytes';
            const k = 1024;
            const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
            const i = Math.floor(Math.log(bytes) / Math.log(k));
            return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
        },
        extractFileNameFromUrl: function(url) {
            try {
                const urlObj = new URL(url);
                const pathname = urlObj.pathname;
                const segments = pathname.split('/');
                
                for (let i = segments.length - 1; i >= 0; i--) {
                    const segment = segments[i];
                    if (segment && segment.includes('.') && segment.length < 100) {
                        const decoded = decodeURIComponent(segment);
                        if (!decoded.includes('/')) {
                            return decoded;
                        }
                    }
                }
                
                const fileName = urlObj.searchParams.get('filename') || 
                                urlObj.searchParams.get('fname') ||
                                urlObj.searchParams.get('name') ||
                                urlObj.searchParams.get('response-content-disposition');
                
                if (fileName) {
                    const match = fileName.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
                    if (match) {
                        return decodeURIComponent(match[1].replace(/['"]/g, ''));
                    }
                    return decodeURIComponent(fileName);
                }
                
                return null;
            } catch (e) {
                return null;
            }
        },
        isDownloadUrl: function(url) {
            if (!url || typeof url !== 'string' || url.length < 10) return false;
            
            const downloadKeywords = [
                'dlink', 'download_url', 'download', 'redirect',
                '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv',
                '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2',
                '.exe', '.apk', '.iso', '.dmg', '.pkg',
                '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
                '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp',
                '.mp3', '.flac', '.wav', '.aac', '.ogg',
                'aliyuncs.com', 'qiniucdn.com', 'bdstatic.com',
                'baidupcs.com', 'quark.cn', 'pan.baidu.com',
                'pcs.baidu.com', 'd.pcs.baidu.com'
            ];
            
            const lowerUrl = url.toLowerCase();
            for (const keyword of downloadKeywords) {
                if (lowerUrl.includes(keyword.toLowerCase())) {
                    return true;
                }
            }
            
            return false;
        },
        deepExtractLinksFromJson: function(obj, links, fileName) {
            if (!obj) return;
            
            if (typeof obj === 'string') {
                if (this.isDownloadUrl(obj) && !links.some(l => l.url === obj)) {
                    const extractedName = this.extractFileNameFromUrl(obj);
                    links.push({
                        name: fileName || extractedName || '未知文件',
                        url: obj,
                        referer: window.location.href,
                        cookies: this.getCookies()
                    });
                }
                return;
            }
            
            if (Array.isArray(obj)) {
                for (const item of obj) {
                    this.deepExtractLinksFromJson(item, links, fileName);
                }
                return;
            }
            
            if (typeof obj === 'object') {
                let currentFileName = fileName;
                
                if (obj.server_filename || obj.filename || obj.name || obj.file_name) {
                    currentFileName = obj.server_filename || obj.filename || obj.name || obj.file_name;
                }
                
                for (const key in obj) {
                    const value = obj[key];
                    const lowerKey = key.toLowerCase();
                    
                    if (lowerKey.includes('dlink') || 
                        lowerKey.includes('download_url') || 
                        lowerKey.includes('downloadurl') ||
                        lowerKey.includes('redirect') ||
                        lowerKey.includes('url') && lowerKey !== 'referer' && lowerKey !== 'useragent') {
                        if (typeof value === 'string' && this.isDownloadUrl(value) && !links.some(l => l.url === value)) {
                            const extractedName = currentFileName || this.extractFileNameFromUrl(value);
                            links.push({
                                name: extractedName || '未知文件',
                                url: value,
                                referer: window.location.href,
                                cookies: this.getCookies(),
                                size: obj.size || 0
                            });
                        }
                    }
                    
                    this.deepExtractLinksFromJson(value, links, currentFileName);
                }
            }
        }
    };

    const IDM_TRIGGER = {
        triggeredUrls: new Set(),
        
        triggerWithDirectAccess: function(url, referer, cookies, fileName) {
            UTILS.log('【IDM触发方式1: 直接访问URL (让IDM扩展自动捕获)');
            
            try {
                const iframe = document.createElement('iframe');
                iframe.style.display = 'none';
                iframe.style.width = '0';
                iframe.style.height = '0';
                iframe.style.border = 'none';
                iframe.style.position = 'absolute';
                iframe.style.left = '-9999px';
                iframe.style.top = '-9999px';
                
                document.body.appendChild(iframe);
                
                iframe.onload = function() {
                    UTILS.log('iframe加载完成');
                    setTimeout(() => {
                        if (iframe.parentNode) {
                            iframe.parentNode.removeChild(iframe);
                        }
                    }, 3000);
                };
                
                iframe.onerror = function() {
                    UTILS.log('iframe加载出错');
                    setTimeout(() => {
                        if (iframe.parentNode) {
                            iframe.parentNode.removeChild(iframe);
                        }
                    }, 3000);
                };
                
                iframe.src = url;
                
                UTILS.log('已创建iframe访问URL:', url.substring(0, 60) + '...');
                return true;
            } catch (e) {
                UTILS.error('直接访问URL失败:', e);
                return false;
            }
        },
        
        triggerWithAnchorTag: function(url, referer, cookies, fileName) {
            UTILS.log('【IDM触发方式2: 使用a标签模拟点击】');
            
            try {
                const link = document.createElement('a');
                link.href = url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.style.display = 'none';
                
                document.body.appendChild(link);
                
                const event = new MouseEvent('click', {
                    view: window,
                    bubbles: true,
                    cancelable: true
                });
                
                link.dispatchEvent(event);
                
                setTimeout(() => {
                    if (link.parentNode) {
                        link.parentNode.removeChild(link);
                    }
                }, 1000);
                
                UTILS.log('a标签点击事件已触发');
                return true;
            } catch (e) {
                UTILS.error('a标签触发失败:', e);
                return false;
            }
        },
        
        triggerWithWindowOpen: function(url, referer, cookies, fileName) {
            UTILS.log('【IDM触发方式3: 使用window.open】');
            
            try {
                const win = window.open(url, '_blank', 'width=1,height=1,left=-9999,top=-9999,scrollbars=no,menubar=no,toolbar=no,location=no,status=no');
                
                if (win) {
                    setTimeout(() => {
                        try {
                            win.close();
                        } catch (e) {
                                UTILS.log('关闭窗口失败(可能被浏览器阻止)');
                            }
                        }, 2000);
                    UTILS.log('window.open已执行');
                    return true;
                } else {
                    UTILS.log('window.open被浏览器阻止');
                    return false;
                }
            } catch (e) {
                UTILS.error('window.open触发失败:', e);
                return false;
            }
        },
        
        triggerWithFetch: function(url, referer, cookies, fileName) {
            UTILS.log('【IDM触发方式4: 使用fetch请求(让IDM捕获请求)】');
            
            return new Promise((resolve) => {
                try {
                    const controller = new AbortController();
                    const timeoutId = setTimeout(() => controller.abort(), 5000);
                    
                    fetch(url, {
                        method: 'GET',
                        mode: 'no-cors',
                        credentials: 'include',
                        signal: controller.signal
                    }).then(() => {
                        clearTimeout(timeoutId);
                        UTILS.log('fetch请求完成');
                        resolve(true);
                    }).catch((error) => {
                        clearTimeout(timeoutId);
                        if (error.name === 'AbortError') {
                            UTILS.log('fetch请求已中止(预期行为)');
                        } else {
                            UTILS.log('fetch请求出错(可能已被IDM捕获):', error.message);
                        }
                        resolve(true);
                    });
                } catch (e) {
                    UTILS.error('fetch触发失败:', e);
                    resolve(false);
                }
            });
        },
        
        copyToClipboard: function(url, fileName) {
            UTILS.log('【备用方案: 复制链接到剪贴板】');
            
            try {
                GM_setClipboard(url);
                GM_notification({
                    title: '网盘直链IDM助手',
                    text: `下载链接已复制到剪贴板:\n${fileName || '未知文件'}\n\n请在IDM中点击"添加URL"粘贴链接`,
                    timeout: 10000
                });
                UTILS.log('链接已复制到剪贴板');
                return true;
            } catch (e) {
                UTILS.error('复制到剪贴板失败:', e);
                return false;
            }
        },
        
        showDownloadPanel: function(links) {
            UTILS.log('显示下载面板');
            
            const existingPanel = document.getElementById('idm-download-panel');
            if (existingPanel) {
                existingPanel.remove();
            }
            
            const panel = document.createElement('div');
            panel.id = 'idm-download-panel';
            panel.style.cssText = `
                position: fixed;
                top: 20px;
                right: 20px;
                width: 400px;
                max-height: 80vh;
                background: #fff;
                border-radius: 8px;
                box-shadow: 0 4px 20px rgba(0,0,0,0.3);
                z-index: 2147483647;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                overflow: hidden;
            `;
            
            let linksHtml = '';
            links.forEach((link, index) => {
                const displayName = link.name || '未知文件';
                const displaySize = link.size ? UTILS.formatFileSize(link.size) : '';
                const shortUrl = link.url.substring(0, 50) + '...';
                
                linksHtml += `
                    <div class="idm-link-item" style="padding: 12px; border-bottom: 1px solid #eee; cursor: pointer;" data-index="${index}">
                        <div style="font-weight: 500; color: #333; margin-bottom: 4px; word-break: break-all;">${displayName}</div>
                        <div style="font-size: 12px; color: #666; margin-bottom: 4px;">${displaySize}</div>
                        <div style="font-size: 11px; color: #999; word-break: break-all;">${shortUrl}</div>
                        <div style="margin-top: 8px;">
                            <button class="idm-btn-trigger" style="background: #4CAF50; color: white; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer; font-size: 12px; margin-right: 8px;">触发IDM下载</button>
                            <button class="idm-btn-copy" style="background: #2196F3; color: white; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer; font-size: 12px;">复制链接</button>
                            <button class="idm-btn-open" style="background: #FF9800; color: white; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer; font-size: 12px;">新窗口打开</button>
                        </div>
                    </div>
                `;
            });
            
            panel.innerHTML = `
                <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 16px; color: white;">
                    <div style="display: flex; justify-content: space-between; align-items: center;">
                        <h3 style="margin: 0; font-size: 16px;">网盘直链IDM助手</h3>
                        <button id="idm-panel-close" style="background: none; border: none; color: white; font-size: 20px; cursor: pointer; padding: 0 8px;">×</button>
                    </div>
                    <p style="margin: 8px 0 0; font-size: 12px; opacity: 0.9;">检测到 ${links.length} 个下载链接</p>
                </div>
                <div style="overflow-y: auto; max-height: calc(80vh - 100px);">
                    ${linksHtml}
                </div>
                <div style="padding: 12px; background: #f5f5f5; border-top: 1px solid #eee;">
                    <p style="margin: 0; font-size: 11px; color: #666; text-align: center;">
                        💡 提示: 如果IDM没有自动弹出，请点击"触发IDM下载"或手动复制链接
                    </p>
                </div>
            `;
            
            document.body.appendChild(panel);
            
            document.getElementById('idm-panel-close').onclick = function() {
                panel.remove();
            };
            
            panel.querySelectorAll('.idm-btn-trigger').forEach((btn, index) => {
                btn.onclick = async function(e) {
                    e.stopPropagation();
                    const link = links[index];
                    await IDM_TRIGGER.triggerDownload(link.url, link.referer, link.cookies, link.name, true);
                };
            });
            
            panel.querySelectorAll('.idm-btn-copy').forEach((btn, index) => {
                btn.onclick = function(e) {
                    e.stopPropagation();
                    const link = links[index];
                    GM_setClipboard(link.url);
                    GM_notification({
                        title: '网盘直链IDM助手',
                        text: `链接已复制:\n${link.name}`,
                        timeout: 3000
                    });
                };
            });
            
            panel.querySelectorAll('.idm-btn-open').forEach((btn, index) => {
                btn.onclick = function(e) {
                    e.stopPropagation();
                    const link = links[index];
                    window.open(link.url, '_blank');
                };
            });
            
            UTILS.log('下载面板已显示');
        },
        
        async triggerDownload(url, referer, cookies, fileName, forceTrigger = false) {
            if (!url) {
                UTILS.error('下载链接为空');
                return false;
            }
            
            if (!forceTrigger && this.triggeredUrls.has(url)) {
                UTILS.log('该链接已触发过，跳过:', fileName);
                return false;
            }
            
            this.triggeredUrls.add(url);
            
            UTILS.log('========================================');
            UTILS.log('开始触发IDM下载:');
            UTILS.log('文件名:', fileName || '未知');
            UTILS.log('URL:', url.substring(0, 80) + '...');
            UTILS.log('========================================');
            
            try {
                GM_notification({
                    title: '网盘直链IDM助手',
                    text: `检测到下载链接:\n${fileName || '未知文件'}\n\n正在尝试触发IDM下载...`,
                    timeout: 5000
                });
            } catch (e) {
                UTILS.log('通知发送失败');
            }
            
            await UTILS.sleep(CONFIG.idmDelay);
            
            const methods = [
                { name: '直接访问URL', method: () => this.triggerWithDirectAccess(url, referer, cookies, fileName) },
                { name: 'a标签点击', method: () => this.triggerWithAnchorTag(url, referer, cookies, fileName) },
                { name: 'window.open', method: () => this.triggerWithWindowOpen(url, referer, cookies, fileName) },
                { name: 'fetch请求', method: () => this.triggerWithFetch(url, referer, cookies, fileName) }
            ];
            
            let success = false;
            
            for (let i = 0; i < methods.length; i++) {
                const { name, method } = methods[i];
                try {
                    UTILS.log(`\n尝试方法 ${i + 1}: ${name}`);
                    const result = await method();
                    if (result) {
                        UTILS.log(`✓ ${name} 执行成功`);
                        success = true;
                    } else {
                        UTILS.log(`✗ ${name} 执行失败，尝试下一个方法`);
                    }
                } catch (e) {
                    UTILS.error(`${name} 触发异常:`, e);
                }
                
                await UTILS.sleep(300);
            }
            
            if (success) {
                UTILS.log('\n========================================');
                UTILS.log('所有触发方法已执行完毕');
                UTILS.log('请检查IDM是否弹出下载对话框');
                UTILS.log('========================================');
                
                try {
                    GM_notification({
                        title: '网盘直链IDM助手',
                        text: `下载任务已触发:\n${fileName || '未知文件'}\n\n✓ 请检查IDM是否弹出下载窗口\n✓ 如果没有弹出，请点击面板中的按钮手动触发`,
                        timeout: 8000
                    });
                } catch (e) {
                    UTILS.log('通知发送失败');
                }
            } else {
                UTILS.error('\n所有触发方法都执行失败');
                
                try {
                    GM_notification({
                        title: '网盘直链IDM助手',
                        text: `自动触发失败:\n${fileName || '未知文件'}\n\n正在复制链接到剪贴板...`,
                        timeout: 5000
                    });
                } catch (e) {
                    UTILS.log('通知发送失败');
                }
                
                this.copyToClipboard(url, fileName);
            }
            
            return success;
        },
        
        async triggerMultipleDownloads(links) {
            if (!links || links.length === 0) {
                UTILS.log('没有下载链接列表为空');
                return;
            }
            
            UTILS.log(`准备触发 ${links.length} 个下载任务`);
            
            this.showDownloadPanel(links);
            
            if (CONFIG.autoTrigger) {
                for (let i = 0; i < links.length; i++) {
                    const link = links[i];
                    await UTILS.sleep(i * 2000);
                    await this.triggerDownload(link.url, link.referer, link.cookies, link.name, false);
                }
            }
        }
    };

    const BAIDU_NETDISK = {
        name: '百度网盘',
        interceptedUrls: new Set(),
        
        isSupported: function() {
            return window.location.hostname.includes('pan.baidu.com');
        },
        
        init: function() {
            UTILS.log('百度网盘模块初始化');
            this.interceptNetworkRequests();
            this.addUI();
            this.monitorDownloadButtons();
        },
        
        interceptNetworkRequests: function() {
            UTILS.log('开始拦截百度网盘网络请求...');
            
            const self = this;
            
            const originalXHROpen = unsafeWindow.XMLHttpRequest.prototype.open;
            const originalXHRSend = unsafeWindow.XMLHttpRequest.prototype.send;
            const originalFetch = unsafeWindow.fetch;
            
            unsafeWindow.XMLHttpRequest.prototype.open = function(method, url) {
                this._url = url;
                this._method = method;
                return originalXHROpen.apply(this, arguments);
            };
            
            unsafeWindow.XMLHttpRequest.prototype.send = function(data) {
                const selfXHR = this;
                const url = this._url;
                
                if (url && self.isBaiduApiUrl(url)) {
                    UTILS.info('拦截到百度API请求 (XMLHttpRequest):', url.substring(0, 100));
                    
                    this.addEventListener('readystatechange', function() {
                        if (this.readyState === 4) {
                            try {
                                const response = this.responseText;
                                if (response) {
                                    self.processBaiduResponse(response, url);
                                }
                            } catch (e) {
                                UTILS.log('解析XMLHttpRequest响应失败:', e);
                            }
                        }
                    });
                }
                
                return originalXHRSend.apply(this, arguments);
            };
            
            unsafeWindow.fetch = async function(url, options) {
                const urlStr = typeof url === 'string' ? url : url.url;
                
                if (urlStr && self.isBaiduApiUrl(urlStr)) {
                    UTILS.info('拦截到百度API请求 (fetch):', urlStr.substring(0, 100));
                }
                
                const response = await originalFetch.apply(this, arguments);
                
                if (urlStr && self.isBaiduApiUrl(urlStr)) {
                    try {
                        const clonedResponse = response.clone();
                        const text = await clonedResponse.text();
                        
                        if (text) {
                            self.processBaiduResponse(text, urlStr);
                        }
                    } catch (e) {
                        UTILS.log('解析fetch响应失败:', e);
                    }
                }
                
                return response;
            };
            
            UTILS.log('百度网盘网络请求拦截已启用');
        },
        
        isBaiduApiUrl: function(url) {
            if (!url) return false;
            
            const apiKeywords = [
                '/api/sharedownload',
                '/api/download',
                '/api/filemetas',
                '/api/download',
                '/share/wxlist',
                '/share/verify',
                'dlink',
                'download_url'
            ];
            
            for (const keyword of apiKeywords) {
                if (url.includes(keyword)) {
                    return true;
                }
            }
            
            return false;
        },
        
        processBaiduResponse: function(responseText, requestUrl) {
            try {
                UTILS.info('处理百度网盘响应...');
                
                let jsonData;
                try {
                    jsonData = JSON.parse(responseText);
                } catch (e) {
                    UTILS.log('响应不是JSON格式，尝试提取URL');
                    const links = [];
                    UTILS.deepExtractLinksFromJson(responseText, links);
                    if (links && links.length > 0) {
                        UTILS.info(`从响应文本中提取到 ${links.length} 个链接`);
                        IDM_TRIGGER.triggerMultipleDownloads(links);
                    }
                    return;
                }
                
                UTILS.info('响应JSON:', JSON.stringify(jsonData).substring(0, 200));
                
                const links = [];
                
                if (jsonData.list && Array.isArray(jsonData.list)) {
                    for (const item of jsonData.list) {
                        if (item.dlink) {
                            const fileName = item.server_filename || item.filename || item.name;
                            const downloadUrl = item.dlink;
                            
                            if (downloadUrl && !links.every(l => l.url !== downloadUrl)) {
                                links.push({
                                    name: fileName || '百度网盘下载',
                                    url: downloadUrl,
                                    size: item.size || 0,
                                    referer: window.location.href,
                                    cookies: UTILS.getCookies()
                                });
                            }
                        }
                    }
                }
                
                if (jsonData.info && Array.isArray(jsonData.info)) {
                    for (const item of jsonData.info) {
                        if (item.dlink) {
                            const fileName = item.server_filename || item.filename || item.name;
                            const downloadUrl = item.dlink;
                            
                            if (downloadUrl && !links.some(l => l.url === downloadUrl)) {
                                links.push({
                                    name: fileName || '百度网盘下载',
                                    url: downloadUrl,
                                    size: item.size || 0,
                                    referer: window.location.href,
                                    cookies: UTILS.getCookies()
                                });
                            }
                        }
                    }
                }
                
                UTILS.deepExtractLinksFromJson(jsonData, links);
                
                if (links.length > 0) {
                    UTILS.info(`✓ 从百度API响应中提取到 ${links.length} 个下载链接:`);
                    links.forEach((link, index) => {
                        UTILS.info(`  ${index + 1}. ${link.name} - ${link.url.substring(0, 60)}...`);
                    });
                    
                    IDM_TRIGGER.triggerMultipleDownloads(links);
                } else {
                    UTILS.log('响应中未找到下载链接');
                }
                
            } catch (e) {
                UTILS.error('处理百度网盘响应失败:', e);
            }
        },
        
        monitorDownloadButtons: function() {
            UTILS.log('开始监控百度网盘下载按钮...');
            
            const self = this;
            
            const observer = new MutationObserver(function(mutations) {
                for (const mutation of mutations) {
                    if (mutation.type === 'childList' || mutation.type === 'attributes') {
                        self.hookDownloadButtons();
                    }
                }
            });
            
            observer.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'style']
            });
            
            this.hookDownloadButtons();
            
            UTILS.log('百度网盘下载按钮监控已启用');
        },
        
        hookDownloadButtons: function() {
            const downloadSelectors = [
                '.g-button-download',
                '.wp-s-pan-btn--download',
                '[class*="download"] button',
                'button[class*="download"]',
                'a[class*="download"]',
                '.download-btn',
                '[data-action="download"]'
            ];
            
            for (const selector of downloadSelectors) {
                const buttons = document.querySelectorAll(selector);
                buttons.forEach(btn => {
                    if (!btn.dataset.idmHooked) {
                        btn.dataset.idmHooked = 'true';
                        
                        const originalOnClick = btn.onclick;
                        
                        btn.addEventListener('click', function(e) {
                            UTILS.info('用户点击了下载按钮，等待API响应...');
                            
                            GM_notification({
                                title: '网盘直链IDM助手',
                                text: '已检测到下载操作，正在监听API响应...',
                                timeout: 3000
                            });
                            
                            if (originalOnClick) {
                                return originalOnClick.apply(this, arguments);
                            }
                        }, true);
                        
                        UTILS.log('已Hook下载按钮:', selector);
                    }
                });
            }
        },
        
        addUI: function() {
            const self = this;
            
            const addButton = function() {
                if (document.getElementById('idm-helper-baidu-main')) return;
                
                const toolbarSelectors = [
                    '.wp-s-pan-toolbar',
                    '.g-dropdown-button-group',
                    '[class*="toolbar"]',
                    '[class*="action-bar"]'
                ];
                
                let toolbar = null;
                for (const selector of toolbarSelectors) {
                    toolbar = document.querySelector(selector);
                    if (toolbar) break;
                }
                
                if (!toolbar) {
                    const downloadBtn = document.querySelector('.g-button-download, .wp-s-pan-btn--download, [class*="download"] button');
                    if (downloadBtn) {
                        toolbar = downloadBtn.parentNode;
                    }
                }
                
                if (toolbar) {
                    const idmBtn = document.createElement('button');
                    idmBtn.id = 'idm-helper-baidu-main';
                    idmBtn.className = 'g-button';
                    idmBtn.innerHTML = '🔗 IDM下载助手';
                    idmBtn.style.cssText = `
                        margin-left: 8px;
                        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                        border: none;
                        color: white;
                        padding: 8px 16px;
                        text-align: center;
                        text-decoration: none;
                        display: inline-flex;
                        align-items: center;
                        font-size: 14px;
                        cursor: pointer;
                        border-radius: 4px;
                        transition: all 0.3s ease;
                    `;
                    
                    idmBtn.onmouseenter = function() {
                        this.style.transform = 'scale(1.05)';
                        this.style.boxShadow = '0 2px 8px rgba(102, 126, 234, 0.4)';
                    };
                    
                    idmBtn.onmouseleave = function() {
                        this.style.transform = 'scale(1)';
                        this.style.boxShadow = 'none';
                    };
                    
                    idmBtn.onclick = function() {
                        GM_notification({
                            title: '网盘直链IDM助手',
                            text: '使用方法:\n\n1. 选择要下载的文件\n2. 点击网盘自带的"下载"按钮\n3. 脚本会自动捕获下载链接并触发IDM\n\n💡 提示: 点击"下载"按钮后，请查看弹出的下载面板',
                            timeout: 10000
                        });
                    };
                    
                    toolbar.appendChild(idmBtn);
                    UTILS.log('已添加IDM助手按钮到百度网盘工具栏');
                }
            };
            
            const observer = new MutationObserver(function(mutations) {
                addButton();
            });
            
            observer.observe(document.body, {
                childList: true,
                subtree: true
            });
            
            addButton();
        }
    };

    const QUARK_NETDISK = {
        name: '夸克网盘',
        interceptedUrls: new Set(),
        
        isSupported: function() {
            return window.location.hostname.includes('pan.quark.cn') || 
                   window.location.hostname.includes('drive.quark.cn');
        },
        
        init: function() {
            UTILS.log('夸克网盘模块初始化');
            this.interceptNetworkRequests();
            this.addUI();
            this.monitorDownloadButtons();
        },
        
        interceptNetworkRequests: function() {
            UTILS.log('开始拦截夸克网盘网络请求...');
            
            const self = this;
            
            const originalXHROpen = unsafeWindow.XMLHttpRequest.prototype.open;
            const originalXHRSend = unsafeWindow.XMLHttpRequest.prototype.send;
            const originalFetch = unsafeWindow.fetch;
            
            unsafeWindow.XMLHttpRequest.prototype.open = function(method, url) {
                this._url = url;
                this._method = method;
                return originalXHROpen.apply(this, arguments);
            };
            
            unsafeWindow.XMLHttpRequest.prototype.send = function(data) {
                const selfXHR = this;
                const url = this._url;
                
                if (url && self.isQuarkApiUrl(url)) {
                    UTILS.info('拦截到夸克API请求 (XMLHttpRequest):', url.substring(0, 100));
                    
                    this.addEventListener('readystatechange', function() {
                        if (this.readyState === 4) {
                            try {
                                const response = this.responseText;
                                if (response) {
                                    self.processQuarkResponse(response, url);
                                }
                            } catch (e) {
                                UTILS.log('解析XMLHttpRequest响应失败:', e);
                            }
                        }
                    });
                }
                
                return originalXHRSend.apply(this, arguments);
            };
            
            unsafeWindow.fetch = async function(url, options) {
                const urlStr = typeof url === 'string' ? url : url.url;
                
                if (urlStr && self.isQuarkApiUrl(urlStr)) {
                    UTILS.info('拦截到夸克API请求 (fetch):', urlStr.substring(0, 100));
                }
                
                const response = await originalFetch.apply(this, arguments);
                
                if (urlStr && self.isQuarkApiUrl(urlStr)) {
                    try {
                        const clonedResponse = response.clone();
                        const text = await clonedResponse.text();
                        
                        if (text) {
                            self.processQuarkResponse(text, urlStr);
                        }
                    } catch (e) {
                        UTILS.log('解析fetch响应失败:', e);
                    }
                }
                
                return response;
            };
            
            UTILS.log('夸克网盘网络请求拦截已启用');
        },
        
        isQuarkApiUrl: function(url) {
            if (!url) return false;
            
            const apiKeywords = [
                '/download',
                '/file/download',
                '/share/download',
                'download_url',
                'get_downurl',
                'aliyuncs.com',
                'qiniucdn.com'
            ];
            
            for (const keyword of apiKeywords) {
                if (url.includes(keyword)) {
                    return true;
                }
            }
            
            return false;
        },
        
        processQuarkResponse: function(responseText, requestUrl) {
            try {
                UTILS.info('处理夸克网盘响应...');
                
                let jsonData;
                try {
                    jsonData = JSON.parse(responseText);
                } catch (e) {
                    UTILS.log('响应不是JSON格式，尝试提取URL');
                    const links = [];
                    UTILS.deepExtractLinksFromJson(responseText, links);
                    if (links && links.length > 0) {
                        UTILS.info(`从响应文本中提取到 ${links.length} 个链接`);
                        IDM_TRIGGER.triggerMultipleDownloads(links);
                    }
                    return;
                }
                
                UTILS.info('响应JSON:', JSON.stringify(jsonData).substring(0, 200));
                
                const links = [];
                
                if (jsonData.data) {
                    if (jsonData.data.download_url || jsonData.data.down_url || jsonData.data.url) {
                        const downloadUrl = jsonData.data.download_url || jsonData.data.down_url || jsonData.data.url;
                        const fileName = jsonData.data.file_name || jsonData.data.fname || jsonData.data.name;
                        
                        if (downloadUrl) {
                            links.push({
                                name: fileName || '夸克网盘下载',
                                url: downloadUrl,
                                size: jsonData.data.size || 0,
                                referer: window.location.href,
                                cookies: UTILS.getCookies()
                            });
                        }
                    }
                    
                    if (jsonData.data.list || jsonData.data.files || Array.isArray(jsonData.data)) {
                        const items = jsonData.data.list || jsonData.data.files || jsonData.data;
                        for (const item of items) {
                            if (item && (item.download_url || item.down_url || item.url)) {
                                const downloadUrl = item.download_url || item.down_url || item.url;
                                const fileName = item.file_name || item.fname || item.name;
                                
                                if (downloadUrl && !links.some(l => l.url === downloadUrl)) {
                                    links.push({
                                        name: fileName || '夸克网盘下载',
                                        url: downloadUrl,
                                        size: item.size || 0,
                                        referer: window.location.href,
                                        cookies: UTILS.getCookies()
                                    });
                                }
                            }
                        }
                    }
                }
                
                UTILS.deepExtractLinksFromJson(jsonData, links);
                
                if (links.length > 0) {
                    UTILS.info(`✓ 从夸克API响应中提取到 ${links.length} 个下载链接:`);
                    links.forEach((link, index) => {
                        UTILS.info(`  ${index + 1}. ${link.name} - ${link.url.substring(0, 60)}...`);
                    });
                    
                    IDM_TRIGGER.triggerMultipleDownloads(links);
                } else {
                    UTILS.log('响应中未找到下载链接');
                }
                
            } catch (e) {
                UTILS.error('处理夸克网盘响应失败:', e);
            }
        },
        
        monitorDownloadButtons: function() {
            UTILS.log('开始监控夸克网盘下载按钮...');
            
            const self = this;
            
            const observer = new MutationObserver(function(mutations) {
                for (const mutation of mutations) {
                    if (mutation.type === 'childList' || mutation.type === 'attributes') {
                        self.hookDownloadButtons();
                    }
                }
            });
            
            observer.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'style']
            });
            
            this.hookDownloadButtons();
            
            UTILS.log('夸克网盘下载按钮监控已启用');
        },
        
        hookDownloadButtons: function() {
            const downloadSelectors = [
                'button[class*="download"]',
                '[class*="download"] button',
                'a[class*="download"]',
                '.download-btn',
                '[data-action="download"]',
                '[class*="action-bar"] button',
                '.btn-download'
            ];
            
            for (const selector of downloadSelectors) {
                const buttons = document.querySelectorAll(selector);
                buttons.forEach(btn => {
                    if (!btn.dataset.idmHooked) {
                        btn.dataset.idmHooked = 'true';
                        
                        const originalOnClick = btn.onclick;
                        
                        btn.addEventListener('click', function(e) {
                            UTILS.info('用户点击了下载按钮，等待API响应...');
                            
                            GM_notification({
                                title: '网盘直链IDM助手',
                                text: '已检测到下载操作，正在监听API响应...',
                                timeout: 3000
                            });
                            
                            if (originalOnClick) {
                                return originalOnClick.apply(this, arguments);
                            }
                        }, true);
                        
                        UTILS.log('已Hook下载按钮:', selector);
                    }
                });
            }
        },
        
        addUI: function() {
            const self = this;
            
            const addButton = function() {
                if (document.getElementById('idm-helper-quark-main')) return;
                
                const toolbarSelectors = [
                    '[class*="toolbar"]',
                    '[class*="action-bar"]',
                    '[class*="header"]'
                ];
                
                let toolbar = null;
                for (const selector of toolbarSelectors) {
                    toolbar = document.querySelector(selector);
                    if (toolbar) break;
                }
                
                if (!toolbar) {
                    const downloadBtn = document.querySelector('button[class*="download"], [class*="download"] button');
                    if (downloadBtn) {
                        toolbar = downloadBtn.parentNode;
                    }
                }
                
                if (toolbar) {
                    const idmBtn = document.createElement('button');
                    idmBtn.id = 'idm-helper-quark-main';
                    idmBtn.innerHTML = '🔗 IDM下载助手';
                    idmBtn.style.cssText = `
                        margin-left: 8px;
                        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                        border: none;
                        color: white;
                        padding: 8px 16px;
                        text-align: center;
                        text-decoration: none;
                        display: inline-flex;
                        align-items: center;
                        font-size: 14px;
                        cursor: pointer;
                        border-radius: 4px;
                        transition: all 0.3s ease;
                    `;
                    
                    idmBtn.onmouseenter = function() {
                        this.style.transform = 'scale(1.05)';
                        this.style.boxShadow = '0 2px 8px rgba(102, 126, 234, 0.4)';
                    };
                    
                    idmBtn.onmouseleave = function() {
                        this.style.transform = 'scale(1)';
                        this.style.boxShadow = 'none';
                    };
                    
                    idmBtn.onclick = function() {
                        GM_notification({
                            title: '网盘直链IDM助手',
                            text: '使用方法:\n\n1. 选择要下载的文件\n2. 点击网盘自带的"下载"按钮\n3. 脚本会自动捕获下载链接并触发IDM\n\n💡 提示: 点击"下载"按钮后，请查看弹出的下载面板',
                            timeout: 10000
                        });
                    };
                    
                    toolbar.appendChild(idmBtn);
                    UTILS.log('已添加IDM助手按钮到夸克网盘工具栏');
                }
            };
            
            const observer = new MutationObserver(function(mutations) {
                addButton();
            });
            
            observer.observe(document.body, {
                childList: true,
                subtree: true
            });
            
            addButton();
        }
    };

    const PLATFORMS = [BAIDU_NETDISK, QUARK_NETDISK];

    function init() {
        UTILS.log('========================================');
        UTILS.log('网盘直链IDM下载助手 v2.0.0');
        UTILS.log('========================================');
        UTILS.log('当前URL:', window.location.href);
        UTILS.log('运行模式:', 'document-start');
        
        let activePlatform = null;
        
        for (const platform of PLATFORMS) {
            if (platform.isSupported()) {
                activePlatform = platform;
                break;
            }
        }
        
        if (activePlatform) {
            UTILS.log('✓ 检测到支持的平台:', activePlatform.name);
            
            activePlatform.init();
            
            UTILS.log('========================================');
            UTILS.log('平台初始化完成:', activePlatform.name);
            UTILS.log('========================================');
            
            try {
                GM_registerMenuCommand('🔧 启用/禁用自动触发', function() {
                    const current = GM_getValue('autoTrigger', CONFIG.autoTrigger);
                    const newValue = !current;
                    GM_setValue('autoTrigger', newValue);
                    CONFIG.autoTrigger = newValue;
                    GM_notification({
                        title: '网盘直链IDM助手',
                        text: `自动触发已${newValue ? '启用' : '禁用'}`,
                        timeout: 3000
                    });
                });
                
                GM_registerMenuCommand('📋 显示调试信息', function() {
                    const info = {
                        platform: activePlatform.name,
                        url: window.location.href,
                        autoTrigger: GM_getValue('autoTrigger', CONFIG.autoTrigger),
                        triggeredCount: IDM_TRIGGER.triggeredUrls.size
                    };
                    console.log('调试信息:', info);
                    GM_notification({
                        title: '网盘直链IDM助手',
                        text: `调试信息已输出到控制台\n\n平台: ${info.platform}\n自动触发: ${info.autoTrigger ? '启用' : '禁用'}\n已触发: ${info.triggeredCount} 个链接`,
                        timeout: 5000
                    });
                });
                
                GM_registerMenuCommand('🔄 重置已触发链接', function() {
                    IDM_TRIGGER.triggeredUrls.clear();
                    GM_notification({
                        title: '网盘直链IDM助手',
                        text: '已重置已触发链接列表',
                        timeout: 3000
                    });
                });
            } catch (e) {
                UTILS.log('注册菜单命令失败:', e);
            }
            
        } else {
            UTILS.log('当前页面不支持任何网盘平台');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
